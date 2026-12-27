import * as THREE from 'three';
import { PET_CONFIGS } from '../config/petsAndMounts';
import { logicToWorld3D } from '../engine3d/CoordUtils';
import { ProjectedWorldEntities } from '../engine3d/GameEngine3D';
import { FloatingTextEvent } from '../engine3d/VfxManager3D';
import { EventBus, GAME_EVENTS } from '../systems/EventBus';

interface ActiveFloatDom {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  elapsedMs: number;
  durationMs: number;
  riseHeight: number;
}

interface ActiveSpeechBubble {
  el: HTMLDivElement;
  expiresAt: number;
}

/**
 * 3D 世界頭頂 HTML 投影圖層：
 * - 每幀將 NPC 名牌、遠端玩家青綠名牌與血條、4 秒對話氣泡、寵物迷你名稱、怪物血條與異常狀態、礦脈標籤與飄浮傷害數字精準投影至 2D 螢幕
 */
export class WorldOverlay {
  private npcEls = new Map<string, HTMLDivElement>();
  private portalEls = new Map<string, HTMLDivElement>();
  private monsterEls = new Map<
    string,
    { root: HTMLDivElement; statuses: HTMLDivElement; fill: HTMLDivElement }
  >();
  private remotePlayerEls = new Map<
    string,
    { root: HTMLDivElement; guildTag: HTMLDivElement; label: HTMLDivElement; fill: HTMLDivElement }
  >();
  private localPlayerGuildEl: HTMLDivElement | null = null;
  private petEls = new Map<string, HTMLDivElement>();
  private speechBubbles = new Map<string, ActiveSpeechBubble>();
  private oreEls = new Map<string, HTMLDivElement>();
  private floatingTexts: ActiveFloatDom[] = [];
  private tmpVec = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {
    EventBus.on(GAME_EVENTS.SPEECH_BUBBLE, (payload: unknown) => {
      const { targetKey, text } = payload as { targetKey: string; text: string };
      if (!targetKey || !text) return;
      this.showSpeechBubble(targetKey, text);
    });
  }

  showSpeechBubble(targetKey: string, text: string, durationMs = 4000): void {
    const existing = this.speechBubbles.get(targetKey);
    if (existing) {
      existing.el.textContent = text;
      existing.el.style.opacity = '1';
      existing.expiresAt = performance.now() + durationMs;
      return;
    }

    const el = document.createElement('div');
    el.className = 'world-speech-bubble';
    el.textContent = text;
    el.style.display = 'none';
    this.container.appendChild(el);
    this.speechBubbles.set(targetKey, {
      el,
      expiresAt: performance.now() + durationMs,
    });
  }

  spawnFloatingText(evt: FloatingTextEvent): void {
    const isLevelUp = evt.style === 'levelUp';
    const el = document.createElement('div');
    el.className = isLevelUp ? 'floating-dmg level-up-float' : 'floating-dmg';
    el.textContent = evt.text;
    el.style.color = evt.color;
    el.style.fontSize = `${evt.fontSize}px`;
    this.container.appendChild(el);

    this.floatingTexts.push({
      el,
      worldPos: logicToWorld3D(evt.logicX, evt.logicY, evt.heightOffset),
      elapsedMs: 0,
      durationMs: isLevelUp ? 2150 : 880,
      riseHeight: isLevelUp ? 2.45 : 1.75,
    });
  }

  clear(): void {
    this.container.innerHTML = '';
    this.npcEls.clear();
    this.portalEls.clear();
    this.monsterEls.clear();
    this.remotePlayerEls.clear();
    this.localPlayerGuildEl = null;
    this.petEls.clear();
    this.speechBubbles.clear();
    this.oreEls.clear();
    this.floatingTexts = [];
  }

  update(data: ProjectedWorldEntities, deltaMs: number): void {
    const {
      camera,
      viewportWidth,
      viewportHeight,
      npcs,
      portals,
      monsters,
      ores,
      player,
      remotePlayers,
    } = data;

    const projectToScreen = (pos: THREE.Vector3): { x: number; y: number; visible: boolean } => {
      this.tmpVec.copy(pos).project(camera);
      if (this.tmpVec.z < -1 || this.tmpVec.z > 1) {
        return { x: -999, y: -999, visible: false };
      }
      const x = (this.tmpVec.x * 0.5 + 0.5) * viewportWidth;
      const y = (-this.tmpVec.y * 0.5 + 0.5) * viewportHeight;
      const visible = x >= -120 && x <= viewportWidth + 120 && y >= -80 && y <= viewportHeight + 80;
      return { x, y, visible };
    };

    // 1. NPC 名牌
    const activeNpcIds = new Set<string>();
    for (const npc of npcs) {
      activeNpcIds.add(npc.id);
      let el = this.npcEls.get(npc.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'world-tag';
        el.innerHTML = `<div class="npc-name">${npc.name}</div><div class="npc-title">${npc.title}</div>`;
        this.container.appendChild(el);
        this.npcEls.set(npc.id, el);
      }
      const p = projectToScreen(npc.model.getHeadWorldPosition(0.32));
      if (p.visible) {
        el.style.display = 'block';
        el.style.left = `${p.x}px`;
        el.style.top = `${p.y}px`;
      } else {
        el.style.display = 'none';
      }
    }
    for (const [id, el] of this.npcEls.entries()) {
      if (!activeNpcIds.has(id)) {
        el.remove();
        this.npcEls.delete(id);
      }
    }

    // 1.5 世界傳送陣標籤
    const activePortalIds = new Set<string>();
    for (const portal of portals) {
      activePortalIds.add(portal.placement.id);
      let el = this.portalEls.get(portal.placement.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'world-tag portal-tag';
        el.innerHTML = `<div class="portal-name">🌀 ${portal.placement.label}</div><div class="npc-title">按 [F] 開啟世界傳送門</div>`;
        this.container.appendChild(el);
        this.portalEls.set(portal.placement.id, el);
      }
      const p = projectToScreen(portal.getHeadWorldPosition());
      if (p.visible) {
        el.style.display = 'block';
        el.style.left = `${p.x}px`;
        el.style.top = `${p.y}px`;
      } else {
        el.style.display = 'none';
      }
    }
    for (const [id, el] of this.portalEls.entries()) {
      if (!activePortalIds.has(id)) {
        el.remove();
        this.portalEls.delete(id);
      }
    }

    // 1.7 本機玩家頭頂雙行名牌（第 1 行：公會名稱［已入會時］；第 2 行：暖金白色 Lv.XX 個人名稱）
    if (player) {
      if (!this.localPlayerGuildEl) {
        const el = document.createElement('div');
        el.className = 'world-tag local-player-hud';
        el.innerHTML = `
          <div class="player-guild-line"></div>
          <div class="player-name-line self"></div>
        `;
        this.container.appendChild(el);
        this.localPlayerGuildEl = el;
      }
      const p = projectToScreen(player.model.getHeadWorldPosition(0.36));
      if (p.visible) {
        this.localPlayerGuildEl.style.display = 'flex';
        this.localPlayerGuildEl.style.left = `${p.x}px`;
        this.localPlayerGuildEl.style.top = `${p.y}px`;
        const gLine = this.localPlayerGuildEl.querySelector('.player-guild-line') as HTMLDivElement;
        const nLine = this.localPlayerGuildEl.querySelector('.player-name-line') as HTMLDivElement;
        const guildDisplay =
          player.guildName && player.guildTag
            ? `[${player.guildTag}] ${player.guildName}`
            : player.guildName
              ? `<${player.guildName}>`
              : player.guildTag
                ? `[${player.guildTag}]`
                : '';
        if (guildDisplay) {
          gLine.style.display = 'block';
          gLine.textContent = guildDisplay;
          gLine.style.color = player.guildColor || '#f59e0b';
        } else {
          gLine.style.display = 'none';
        }
        const awakenStar = player.isAwakened() ? '✦ ' : '';
        nLine.textContent = `${awakenStar}Lv.${player.state.level} ${player.state.characterName}`;
      } else {
        this.localPlayerGuildEl.style.display = 'none';
      }
    } else if (this.localPlayerGuildEl) {
      this.localPlayerGuildEl.style.display = 'none';
    }

    // 1.8 同圖遠端玩家雙行名牌（公會名稱＋角色名稱）與血條
    const activeRemoteUids = new Set<string>();
    for (const rp of remotePlayers) {
      activeRemoteUids.add(rp.uid);
      let entry = this.remotePlayerEls.get(rp.uid);
      if (!entry) {
        const root = document.createElement('div');
        root.className = 'world-tag remote-player-hud';
        root.innerHTML = `
          <div class="player-guild-line remote-guild-line"></div>
          <div class="player-name-line remote-player-label"></div>
          <div class="remote-hp-track"><div class="remote-hp-fill"></div></div>
        `;
        this.container.appendChild(root);
        entry = {
          root,
          guildTag: root.querySelector('.remote-guild-line') as HTMLDivElement,
          label: root.querySelector('.remote-player-label') as HTMLDivElement,
          fill: root.querySelector('.remote-hp-fill') as HTMLDivElement,
        };
        this.remotePlayerEls.set(rp.uid, entry);
      }

      const p = projectToScreen(rp.model.getHeadWorldPosition(0.36));
      if (!p.visible) {
        entry.root.style.display = 'none';
        continue;
      }
      entry.root.style.display = 'flex';
      entry.root.style.left = `${p.x}px`;
      entry.root.style.top = `${p.y}px`;

      const remoteGuildDisplay =
        rp.guildName && rp.guildTag
          ? `[${rp.guildTag}] ${rp.guildName}`
          : rp.guildName
            ? `<${rp.guildName}>`
            : rp.guildTag
              ? `[${rp.guildTag}]`
              : '';
      if (remoteGuildDisplay) {
        entry.guildTag.style.display = 'block';
        entry.guildTag.textContent = remoteGuildDisplay;
        entry.guildTag.style.color = rp.guildColor || '#f59e0b';
      } else {
        entry.guildTag.style.display = 'none';
      }
      entry.label.classList.toggle('party-member', rp.isPartyMember);
      entry.label.classList.toggle('other-player', !rp.isPartyMember);
      entry.root.classList.toggle('party-member', rp.isPartyMember);
      const rpStar = rp.isAwakened ? '✦ ' : '';
      entry.label.textContent = rp.isPartyMember
        ? `🛡 ${rpStar}Lv.${rp.level} ${rp.name}`
        : `${rpStar}Lv.${rp.level} ${rp.name}`;
      const ratio = Math.max(0, Math.min(1, rp.hp / Math.max(1, rp.maxHp)));
      entry.fill.style.width = `${ratio * 100}%`;
    }
    for (const [uid, entry] of this.remotePlayerEls.entries()) {
      if (!activeRemoteUids.has(uid)) {
        entry.root.remove();
        this.remotePlayerEls.delete(uid);
      }
    }

    // 2. 怪物頭頂血條、等級名稱與異常狀態徽章
    const activeMonIds = new Set<string>();
    for (const m of monsters) {
      activeMonIds.add(m.id);
      let entry = this.monsterEls.get(m.id);
      if (!entry) {
        const root = document.createElement('div');
        root.className = 'world-tag monster-hud';
        const raceSuffix =
          m.config.isBoss
            ? ' [BOSS]'
            : m.config.race === 'undead'
              ? ' [不死]'
              : m.config.race === 'dragon'
                ? ' [龍族]'
                : '';
        root.innerHTML = `
          <div class="monster-statuses"></div>
          <div class="monster-label ${m.config.race === 'undead' || m.config.isBoss ? 'undead' : ''}">Lv.${m.config.level} ${m.config.name}${raceSuffix}</div>
          <div class="monster-hp-track"><div class="monster-hp-fill"></div></div>
        `;
        this.container.appendChild(root);
        entry = {
          root,
          statuses: root.querySelector('.monster-statuses') as HTMLDivElement,
          fill: root.querySelector('.monster-hp-fill') as HTMLDivElement,
        };
        this.monsterEls.set(m.id, entry);
      }

      if (!m.isAlive()) {
        entry.root.style.display = 'none';
        continue;
      }

      const p = projectToScreen(m.model.getHeadWorldPosition(0.28));
      if (!p.visible) {
        entry.root.style.display = 'none';
        continue;
      }

      entry.root.style.display = 'flex';
      entry.root.style.left = `${p.x}px`;
      entry.root.style.top = `${p.y}px`;
      const ratio = Math.max(0, Math.min(1, m.hp / m.config.maxHp));
      entry.fill.style.width = `${ratio * 100}%`;
      entry.statuses.textContent = m.getStatusBadges().join(' ');
    }
    for (const [id, entry] of this.monsterEls.entries()) {
      if (!activeMonIds.has(id)) {
        entry.root.remove();
        this.monsterEls.delete(id);
      }
    }

    // 3. 野外礦脈標籤（支援鐵礦／秘銀礦／龍晶礦脈）
    const activeOreIds = new Set<string>();
    for (const ore of ores) {
      activeOreIds.add(ore.id);
      let el = this.oreEls.get(ore.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'world-tag ore-tag';
        this.container.appendChild(el);
        this.oreEls.set(ore.id, el);
      }
      const p = projectToScreen(ore.getHeadWorldPosition());
      const distPlayer = player ? Math.hypot(player.x - ore.x, player.y - ore.y) : 9999;
      if (p.visible && distPlayer < 560) {
        el.style.display = 'block';
        el.style.left = `${p.x}px`;
        el.style.top = `${p.y}px`;
        el.textContent = ore.isAvailable()
          ? `⛏ ${ore.label}`
          : `${ore.label}重生 ${ore.getRespawnRemainingSec()}s`;
      } else {
        el.style.display = 'none';
      }
    }
    for (const [id, el] of this.oreEls.entries()) {
      if (!activeOreIds.has(id)) {
        el.remove();
        this.oreEls.delete(id);
      }
    }

    // 3.4 3D 寵物迷你名牌（本機＋同圖遠端玩家寵物）
    const activePetKeys = new Set<string>();
    const petEntries: Array<{ key: string; pet: import('../entities/Pet3D').Pet3D }> = [];
    if (data.localPet) {
      petEntries.push({ key: 'local_pet', pet: data.localPet });
    }
    for (const rp of remotePlayers) {
      if (rp.pet) {
        petEntries.push({ key: `rp_pet_${rp.uid}`, pet: rp.pet });
      }
    }
    for (const entry of petEntries) {
      activePetKeys.add(entry.key);
      let el = this.petEls.get(entry.key);
      const pCfg = PET_CONFIGS[entry.pet.petId];
      if (!el) {
        el = document.createElement('div');
        el.className = 'world-tag pet-mini-tag';
        this.container.appendChild(el);
        this.petEls.set(entry.key, el);
      }
      el.textContent = `${pCfg.icon} ${pCfg.name}`;
      el.style.color = pCfg.accentColor;
      const p = projectToScreen(entry.pet.getHeadWorldPosition());
      if (p.visible) {
        el.style.display = 'block';
        el.style.left = `${p.x}px`;
        el.style.top = `${p.y}px`;
      } else {
        el.style.display = 'none';
      }
    }
    for (const [key, el] of this.petEls.entries()) {
      if (!activePetKeys.has(key)) {
        el.remove();
        this.petEls.delete(key);
      }
    }

    // 3.5 角色頭頂 4 秒對話氣泡（本機玩家與同圖遠端玩家）
    const nowPerf = performance.now();
    for (const [targetKey, bubble] of this.speechBubbles.entries()) {
      const rem = bubble.expiresAt - nowPerf;
      if (rem <= 0) {
        bubble.el.remove();
        this.speechBubbles.delete(targetKey);
        continue;
      }

      let headPos: THREE.Vector3 | null = null;
      if (targetKey === 'local' && player) {
        headPos = player.model.getHeadWorldPosition(0.85);
      } else {
        const rp = remotePlayers.find((r) => r.uid === targetKey);
        if (rp) {
          headPos = rp.model.getHeadWorldPosition(0.85);
        }
      }

      if (!headPos) {
        bubble.el.style.display = 'none';
        continue;
      }

      const p = projectToScreen(headPos);
      if (p.visible) {
        bubble.el.style.display = 'block';
        bubble.el.style.left = `${p.x}px`;
        bubble.el.style.top = `${p.y}px`;
        bubble.el.style.opacity = rem < 550 ? `${Math.max(0, rem / 550)}` : '1';
      } else {
        bubble.el.style.display = 'none';
      }
    }

    // 4. 3D 飄浮傷害數字
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.elapsedMs += deltaMs;
      const t = f.elapsedMs / f.durationMs;
      if (t >= 1) {
        f.el.remove();
        this.floatingTexts.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const pos = new THREE.Vector3(f.worldPos.x, f.worldPos.y + f.riseHeight * ease, f.worldPos.z);
      const p = projectToScreen(pos);
      if (p.visible) {
        f.el.style.display = 'block';
        f.el.style.left = `${p.x}px`;
        f.el.style.top = `${p.y}px`;
        f.el.style.opacity = `${1 - Math.max(0, (t - 0.35) / 0.65)}`;
      } else {
        f.el.style.display = 'none';
      }
    }
  }
}
