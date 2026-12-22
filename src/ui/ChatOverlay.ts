import { ChatMessage } from '../types/game';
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
 * - 電腦端固定於左下角偏上方（不遮擋 7 格快捷列），按 Enter 快速發話
 * - 手機／觸控端預設收合為小型「💬 聊天」浮動按鈕＋未讀紅點，置於左上狀態欄下方完全避開虛擬搖桿與技能鍵
 * - 內建 4 顆快捷短語按鈕，發話同步觸發 3D 角色頭頂 4 秒對話氣泡
 */
export class ChatOverlay {
  private collapsed = false;
  private isTouchMode = false;
  private isVisible = false;
  private isModalOpen = false;
  private isOnline = false;
  private unreadCount = 0;
  private messages: ChatMessage[] = [];

  private rootEl!: HTMLDivElement;
  private toggleBtn!: HTMLButtonElement;
  private unreadBadge!: HTMLSpanElement;
  private panelEl!: HTMLDivElement;
  private statusEl!: HTMLSpanElement;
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

  private buildDom(): void {
    this.container.innerHTML = `
      <div class="chat-widget" id="chat-widget" style="display:none">
        <button class="chat-fab" id="btn-chat-open" title="展開聊天室">
          💬 聊天
          <span class="chat-unread-dot" id="chat-unread" style="display:none">0</span>
        </button>

        <div class="chat-panel" id="chat-panel">
          <div class="chat-header">
            <div class="chat-title-wrap">
              <span class="chat-title">💬 冒險者頻道</span>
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
              placeholder="輸入訊息（Enter 發送）..."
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
    this.listEl = this.container.querySelector('#chat-messages') as HTMLDivElement;
    this.inputEl = this.container.querySelector('#chat-input') as HTMLInputElement;

    this.toggleBtn.addEventListener('click', () => {
      this.collapsed = false;
      this.unreadCount = 0;
      this.applyLayoutState();
      this.scrollToBottom();
    });

    this.container.querySelector('#btn-chat-collapse')?.addEventListener('click', () => {
      this.collapsed = true;
      this.inputEl.blur();
      this.applyLayoutState();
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
      this.messages = messages;
      if (latestNew && this.collapsed && this.isVisible) {
        this.unreadCount = Math.min(99, this.unreadCount + 1);
      }
      this.renderMessages();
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
        this.applyLayoutState();
      }
      this.inputEl.focus();
    });
  }

  private sendMessage(text: string): void {
    EventBus.emit(GAME_EVENTS.CHAT_SEND, { text });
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
    if (this.messages.length === 0) {
      this.listEl.innerHTML = `<div class="chat-empty-hint">按 Enter 或點快捷短語發言，角色頭頂會彈出 4 秒對話氣泡！</div>`;
      return;
    }

    this.listEl.innerHTML = this.messages
      .map((m) => {
        const offlineTag = m.isLocalOffline ? `<span class="chat-local-tag">本機</span>` : '';
        return `
          <div class="chat-line">
            <span class="chat-time">${formatMsgTime(m.timestamp)}</span>
            <span class="chat-map">[${escapeHtml(m.mapName)}]</span>
            ${offlineTag}
            <span class="chat-author">${escapeHtml(m.name)}</span>
            <span class="chat-text">：${escapeHtml(m.text)}</span>
          </div>
        `;
      })
      .join('');
    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    this.listEl.scrollTop = this.listEl.scrollHeight;
  }
}
