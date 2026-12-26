import { ChatChannel, ChatMessage } from '../types/game';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';

const QUICK_PHRASES = ['集合打王！', '求補血！', '我去挖礦', '打得好！'] as const;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMsgTime(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mi}`;
  } catch {
    return '';
  }
}

/**
 * 遊戲內即時聊天室（ChatOverlay）：
 * - 半透明羊皮紙捲軸風格，支援摺疊／展開
 * - 支援「世界」與「隊伍」雙分頁切換（隊伍訊息存於 parties/{partyId}/chat，僅隊員可見）
 * - 電腦端固定於左下角偏上方（不遮擋 7 格快捷列），按 Enter 快速發話
 * - 手機／觸控端預設收合為小型「💬 聊天」浮動按鈕＋未讀紅點，完全避開虛擬搖桿與技能鍵
 * - 內建 4 顆快捷短語按鈕，發話同步觸發 3D 角色頭頂 4 秒對話氣泡
 */
export class ChatOverlay {
  private collapsed = false;
  private isTouchMode = false;
  private isVisible = false;
  private isModalOpen = false;
  private isOnline = false;
  private inParty = false;
  private inGuild = false;
  private activeChannel: ChatChannel = 'world';
  private unreadCount = 0;
  private partyUnreadCount = 0;
  private guildUnreadCount = 0;
  private worldMessages: ChatMessage[] = [];
  private partyMessages: ChatMessage[] = [];
  private guildMessages: ChatMessage[] = [];

  private rootEl!: HTMLDivElement;
  private toggleBtn!: HTMLButtonElement;
  private unreadBadge!: HTMLSpanElement;
  private panelEl!: HTMLDivElement;
  private statusEl!: HTMLSpanElement;
  private worldTabBtn!: HTMLButtonElement;
  private partyTabBtn!: HTMLButtonElement;
  private partyTabDot!: HTMLSpanElement;
  private guildTabBtn!: HTMLButtonElement;
  private guildTabDot!: HTMLSpanElement;
  private listEl!: HTMLDivElement;
  private inputEl!: HTMLInputElement;

  constructor(private readonly container: HTMLElement, initialTouchMode: boolean) {
    this.isTouchMode = initialTouchMode;
    this.collapsed = this.shouldStartCollapsed();
    this.buildDom();
    this.setupListeners();
    this.applyLayoutState();
  }

  private shouldStartCollapsed(): boolean {
    return (
      this.isTouchMode ||
      window.innerWidth <= 920 ||
      window.innerHeight <= 540
    );
  }

  setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.rootEl.style.display = visible ? 'block' : 'none';
    if (!visible) {
      this.inputEl.blur();
    } else {
      this.collapsed = this.shouldStartCollapsed();
      this.applyLayoutState();
    }
  }

  setTouchMode(touchEnabled: boolean): void {
    if (this.isTouchMode === touchEnabled) return;
    this.isTouchMode = touchEnabled;
    this.collapsed = this.shouldStartCollapsed();
    this.applyLayoutState();
  }

  setOnlineMode(online: boolean): void {
    if (this.isOnline === online) return;
    this.isOnline = online;
    if (this.statusEl) {
      this.statusEl.textContent = online ? '即時連線' : '單機本機';
      this.statusEl.classList.toggle('online', online);
    }
  }

  setInParty(inParty: boolean): void {
    if (this.inParty === inParty) return;
    this.inParty = inParty;
    if (!inParty) {
      this.partyMessages = [];
      this.partyUnreadCount = 0;
      if (this.activeChannel === 'party') {
        this.activeChannel = 'world';
      }
    }
    this.updateChannelTabs();
    this.renderMessages();
  }

  setInGuild(inGuild: boolean): void {
    if (this.inGuild === inGuild) return;
    this.inGuild = inGuild;
    if (!inGuild) {
      this.guildMessages = [];
      this.guildUnreadCount = 0;
      if (this.activeChannel === 'guild') {
        this.activeChannel = 'world';
      }
    }
    this.updateChannelTabs();
    this.renderMessages();
  }

  private buildDom(): void {
    this.container.innerHTML = `
      <div class="chat-widget" id="chat-widget" style="display:none">
        <button class="chat-fab" id="btn-chat-open" title="展開聊天室">
          💬 聊天
          <span class="chat-unread-dot" id="chat-unread" style="display:none">0</span>
        </button>

        <div class="chat-panel" id="chat-panel">
          <div class="chat-header">
            <div class="chat-tab-group">
              <button type="button" class="chat-chan-tab active" id="btn-chat-tab-world">🌍 世界</button>
              <button type="button" class="chat-chan-tab" id="btn-chat-tab-party">
                🛡 隊伍
                <span class="chat-tab-dot" id="chat-party-dot" style="display:none"></span>
              </button>
              <button type="button" class="chat-chan-tab" id="btn-chat-tab-guild">
                🏰 公會
                <span class="chat-tab-dot" id="chat-guild-dot" style="display:none"></span>
              </button>
              <span class="chat-mode-tag" id="chat-mode-tag">單機本機</span>
            </div>
            <button class="chat-collapse-btn" id="btn-chat-collapse" title="收合聊天室">－</button>
          </div>

          <div class="chat-messages" id="chat-messages">
            <div class="chat-empty-hint">按 Enter 或點快捷短語發言，角色頭頂會彈出 4 秒對話氣泡！</div>
          </div>

          <div class="chat-quick-row">
            ${QUICK_PHRASES.map(
              (phrase) =>
                `<button type="button" class="chat-quick-btn" data-quick="${escapeHtml(phrase)}">${escapeHtml(phrase)}</button>`,
            ).join('')}
          </div>

          <form class="chat-input-row" id="chat-form">
            <input
              type="text"
              id="chat-input"
              class="chat-input"
              maxlength="120"
              autocomplete="off"
              placeholder="[世界] 輸入訊息（Enter 發送）..."
            />
            <button type="submit" class="chat-send-btn" id="btn-chat-send">送出</button>
          </form>
        </div>
      </div>
    `;

    this.rootEl = this.container.querySelector('#chat-widget') as HTMLDivElement;
    this.toggleBtn = this.container.querySelector('#btn-chat-open') as HTMLButtonElement;
    this.unreadBadge = this.container.querySelector('#chat-unread') as HTMLSpanElement;
    this.panelEl = this.container.querySelector('#chat-panel') as HTMLDivElement;
    this.statusEl = this.container.querySelector('#chat-mode-tag') as HTMLSpanElement;
    this.worldTabBtn = this.container.querySelector('#btn-chat-tab-world') as HTMLButtonElement;
    this.partyTabBtn = this.container.querySelector('#btn-chat-tab-party') as HTMLButtonElement;
    this.partyTabDot = this.container.querySelector('#chat-party-dot') as HTMLSpanElement;
    this.guildTabBtn = this.container.querySelector('#btn-chat-tab-guild') as HTMLButtonElement;
    this.guildTabDot = this.container.querySelector('#chat-guild-dot') as HTMLSpanElement;
    this.listEl = this.container.querySelector('#chat-messages') as HTMLDivElement;
    this.inputEl = this.container.querySelector('#chat-input') as HTMLInputElement;

    this.toggleBtn.addEventListener('click', () => {
      this.collapsed = false;
      this.unreadCount = 0;
      if (this.activeChannel === 'party') {
        this.partyUnreadCount = 0;
      } else if (this.activeChannel === 'guild') {
        this.guildUnreadCount = 0;
      }
      this.applyLayoutState();
      this.updateChannelTabs();
      this.scrollToBottom();
    });

    this.container.querySelector('#btn-chat-collapse')?.addEventListener('click', () => {
      this.collapsed = true;
      this.inputEl.blur();
      this.applyLayoutState();
    });

    this.worldTabBtn.addEventListener('click', () => {
      this.activeChannel = 'world';
      this.updateChannelTabs();
      this.renderMessages();
    });

    this.partyTabBtn.addEventListener('click', () => {
      this.activeChannel = 'party';
      this.partyUnreadCount = 0;
      this.updateChannelTabs();
      this.renderMessages();
    });

    this.guildTabBtn.addEventListener('click', () => {
      this.activeChannel = 'guild';
      this.guildUnreadCount = 0;
      this.updateChannelTabs();
      this.renderMessages();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phrase = btn.dataset.quick ?? '';
        if (!phrase) return;
        this.sendMessage(phrase);
      });
    });

    this.container.querySelector('#chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.inputEl.value.trim();
      if (text) {
        this.sendMessage(text);
        this.inputEl.value = '';
      }
      this.inputEl.blur();
    });

    this.inputEl.addEventListener('focus', () => {
      EventBus.emit(GAME_EVENTS.CHAT_INPUT_FOCUS, { focused: true });
    });

    this.inputEl.addEventListener('blur', () => {
      EventBus.emit(GAME_EVENTS.CHAT_INPUT_FOCUS, { focused: false });
    });

    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.inputEl.blur();
      }
    });
  }

  private setupListeners(): void {
    EventBus.on(GAME_EVENTS.UI_MODAL_STATE, (payload: unknown) => {
      const { open } = payload as { open: boolean };
      this.isModalOpen = open;
      if (open) {
        this.inputEl.blur();
      }
      this.rootEl.classList.toggle('modal-hidden', open);
    });

    EventBus.on(GAME_EVENTS.CHAT_MESSAGES, (payload: unknown) => {
      const { messages, latestNew } = payload as {
        messages: ChatMessage[];
        latestNew?: ChatMessage;
      };
      this.worldMessages = messages;
      if (latestNew && this.collapsed && this.isVisible) {
        this.unreadCount = Math.min(99, this.unreadCount + 1);
      }
      if (this.activeChannel === 'world') {
        this.renderMessages();
      }
      this.updateUnreadBadge();
    });

    EventBus.on(GAME_EVENTS.PARTY_CHAT_MESSAGES, (payload: unknown) => {
      const { messages, latestNew } = payload as {
        messages: ChatMessage[];
        latestNew?: ChatMessage;
      };
      this.partyMessages = messages;
      if (latestNew && this.isVisible) {
        if (this.collapsed) {
          this.unreadCount = Math.min(99, this.unreadCount + 1);
        }
        if (this.collapsed || this.activeChannel !== 'party') {
          this.partyUnreadCount = Math.min(99, this.partyUnreadCount + 1);
        }
      }
      if (this.activeChannel === 'party') {
        this.renderMessages();
      }
      this.updateChannelTabs();
      this.updateUnreadBadge();
    });

    EventBus.on(GAME_EVENTS.GUILD_CHAT_MESSAGES, (payload: unknown) => {
      const { messages, latestNew } = payload as {
        messages: ChatMessage[];
        latestNew?: ChatMessage;
      };
      this.guildMessages = messages;
      if (latestNew && this.isVisible) {
        if (this.collapsed) {
          this.unreadCount = Math.min(99, this.unreadCount + 1);
        }
        if (this.collapsed || this.activeChannel !== 'guild') {
          this.guildUnreadCount = Math.min(99, this.guildUnreadCount + 1);
        }
      }
      if (this.activeChannel === 'guild') {
        this.renderMessages();
      }
      this.updateChannelTabs();
      this.updateUnreadBadge();
    });

    // 桌面快捷鍵 Enter：未聚焦輸入框時自動展開並聚焦聊天輸入
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (!this.isVisible || this.isModalOpen) return;
      if (e.key !== 'Enter') return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        return;
      }
      e.preventDefault();
      if (this.collapsed) {
        this.collapsed = false;
        this.unreadCount = 0;
        if (this.activeChannel === 'party') this.partyUnreadCount = 0;
        if (this.activeChannel === 'guild') this.guildUnreadCount = 0;
        this.applyLayoutState();
        this.updateChannelTabs();
      }
      this.inputEl.focus();
    });
  }

  private sendMessage(text: string): void {
    EventBus.emit(GAME_EVENTS.CHAT_SEND, { text, channel: this.activeChannel });
  }

  private updateChannelTabs(): void {
    this.worldTabBtn.classList.toggle('active', this.activeChannel === 'world');
    this.partyTabBtn.classList.toggle('active', this.activeChannel === 'party');
    this.partyTabBtn.classList.toggle('party-tab-active', this.activeChannel === 'party');
    this.partyTabDot.style.display =
      this.partyUnreadCount > 0 && this.activeChannel !== 'party' ? 'inline-block' : 'none';

    this.guildTabBtn.classList.toggle('active', this.activeChannel === 'guild');
    this.guildTabBtn.classList.toggle('guild-tab-active', this.activeChannel === 'guild');
    this.guildTabDot.style.display =
      this.guildUnreadCount > 0 && this.activeChannel !== 'guild' ? 'inline-block' : 'none';

    this.inputEl.placeholder =
      this.activeChannel === 'party'
        ? this.inParty
          ? '[隊伍] 僅小隊隊友可見（Enter 發送）...'
          : '尚未加入小隊（按 P 開啟組隊視窗）'
        : this.activeChannel === 'guild'
          ? this.inGuild
            ? '[公會] 跨地圖持久留存（Enter 發送）...'
            : '尚未加入公會（按 G 開啟公會視窗）'
          : '[世界] 輸入訊息（Enter 發送）...';
  }

  private applyLayoutState(): void {
    this.rootEl.classList.toggle('touch-mode', this.isTouchMode);
    this.rootEl.classList.toggle('collapsed', this.collapsed);
    this.panelEl.style.display = this.collapsed ? 'none' : 'flex';
    this.toggleBtn.style.display = this.collapsed ? 'inline-flex' : 'none';
    this.updateUnreadBadge();
  }

  private updateUnreadBadge(): void {
    if (this.collapsed && this.unreadCount > 0) {
      this.unreadBadge.style.display = 'inline-flex';
      this.unreadBadge.textContent = this.unreadCount > 9 ? '9+' : `${this.unreadCount}`;
    } else {
      this.unreadBadge.style.display = 'none';
    }
  }

  private renderMessages(): void {
    if (this.activeChannel === 'party' && !this.inParty) {
      this.listEl.innerHTML = `<div class="chat-empty-hint">尚未加入小隊！按 <strong>P</strong> 或點右上角「👥 組隊」建立或加入好友小隊後，即可使用私密隊伍頻道。</div>`;
      return;
    }
    if (this.activeChannel === 'guild' && !this.inGuild) {
      this.listEl.innerHTML = `<div class="chat-empty-hint">尚未加入公會！按 <strong>G</strong> 或點右上角「🏰 公會」建立或加入公會後，即可使用跨地圖持久公會頻道。</div>`;
      return;
    }

    const list =
      this.activeChannel === 'party'
        ? this.partyMessages
        : this.activeChannel === 'guild'
          ? this.guildMessages
          : this.worldMessages;
    if (list.length === 0) {
      this.listEl.innerHTML =
        this.activeChannel === 'party'
          ? `<div class="chat-empty-hint">🛡 隊伍頻道已就緒（保留最新 30 則，僅隊友可見）！</div>`
          : this.activeChannel === 'guild'
            ? `<div class="chat-empty-hint">🏰 公會頻道已就緒（保留最新 40 則，跨地圖與重登皆可查看）！</div>`
            : `<div class="chat-empty-hint">按 Enter 或點快捷短語發言，角色頭頂會彈出 4 秒對話氣泡！</div>`;
      return;
    }

    this.listEl.innerHTML = list
      .map((m) => {
        if (m.uid === 'system') {
          return `
            <div class="chat-line" style="color:#fde047;background:rgba(250,204,21,0.1);border-left:2px solid #facc15;padding:2px 6px;border-radius:4px;">
              <span class="chat-time">${formatMsgTime(m.timestamp)}</span>
              <span class="chat-text" style="color:#fef08a;font-weight:700;">${escapeHtml(m.text)}</span>
            </div>
          `;
        }
        const offlineTag = m.isLocalOffline ? `<span class="chat-local-tag">本機</span>` : '';
        const partyTag =
          this.activeChannel === 'party' ? `<span class="chat-party-tag">隊伍</span>` : '';
        const guildTag =
          this.activeChannel === 'guild' ? `<span class="chat-guild-tag">公會</span>` : '';
        const lineCls =
          this.activeChannel === 'party'
            ? 'party-line'
            : this.activeChannel === 'guild'
              ? 'guild-line'
              : '';
        return `
          <div class="chat-line ${lineCls}">
            <span class="chat-time">${formatMsgTime(m.timestamp)}</span>
            ${partyTag}${guildTag}
            <span class="chat-map-tag">${escapeHtml(m.mapName || '')}</span>
            ${offlineTag}
            <strong class="chat-name">${escapeHtml(m.name)}</strong><span class="chat-cls">(${escapeHtml(m.className)})</span>：
            <span class="chat-text">${escapeHtml(m.text)}</span>
          </div>
        `;
      })
      .join('');
    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    requestAnimationFrame(() => {
      this.listEl.scrollTop = this.listEl.scrollHeight;
    });
  }
}
