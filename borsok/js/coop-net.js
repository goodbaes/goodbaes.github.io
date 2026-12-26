// Кооп-транспорт НООМАТ: статический «оригинальный хост» + динамические комнаты.
//
// Схема (демо, без сервера-каталога):
//  - Первый посетитель пытается подключиться к статическому originId. Если
//    такого пира нет — пытается занять этот ID и стать оригинальным хостом:
//    он играет в комнате 0 и одновременно ведёт таблицу остальных комнат.
//  - Если оригинал жив, посетитель подключается к нему. Пока в комнате 0 есть
//    место — его сразу сажают игроком. Когда комната 0 заполнена, соединение
//    становится справочным: посетитель шлёт `find`, оригинал отвечает либо
//    `go` (идти к хосту комнаты со свободным слотом), либо `newroom` (свободных
//    комнат нет — посетитель сам становится хостом новой комнаты с выданным
//    UUID). Оригинал хранит список комнат и счётчик занятых слотов; точность
//    счётчика для демо не критична.
//  - Если оригинал не отвечает, посетитель пытается занять статический ID.
//    Кто выиграл гонку — тот новый оригинальный хост; проигравший играет соло.
//    Перерегистрации старых комнат у нового оригинала нет (ваншот-игра).
//  - Если хост комнаты исчезает, его клиенты, как и раньше, отделяются в соло.
//
// Модуль не знает об игре: доставляет объекты и события (role, peer-join,
// peer-leave, message, host-lost).

export class CoopNet {
  constructor({ originId, maxPlayers = 3, onEvent = () => {} }) {
    this.originId = originId;
    this.maxPlayers = maxPlayers;
    this.onEvent = onEvent;
    // idle | boot | origin | host | client | solo | offline
    this.role = 'idle';
    this.slot = null;       // 0 — хост/соло/оригинал; 1..2 — слот клиента
    this.roomId = null;     // originId у оригинала; UUID — у нового хоста/его клиентов
    this.peer = null;
    this.hostConn = null;   // клиент: соединение со своим хостом комнаты
    this.conns = new Map(); // хост: слот -> DataConnection (только игроки)
    this.dirConns = new Set(); // оригинал: справочные соединения (не игроки)
    this.rooms = [];        // оригинал: [{ id, used }] для новых комнат (комната 0 не входит)
    this._originConn = null; // посетитель: соединение с оригиналом (справочный режим)
    this._tryConn = null;    // посетитель: временное соединение с комнатой, куда перенаправили
    this._gen = 0;
    this._claiming = false;
    this._dirReady = false;
    this._backlog = [];
    this._originTimer = null;
    this._joinTimer = null;
    this._claimTimer = null;
  }

  emit(type, payload = {}) {
    try { this.onEvent({ type, ...payload }); }
    catch (err) { console.error('[coop-net] onEvent failed', err); }
  }

  setRole(role, slot = null) {
    this.role = role;
    this.slot = slot;
    this.emit('role', { role, slot });
  }

  get remoteSlots() { return [...this.conns.keys()].sort((a, b) => a - b); }
  get connectedCount() { return 1 + this.conns.size; }

  _clearTimer(name) {
    if (this[name]) { clearTimeout(this[name]); this[name] = null; }
  }

  _clearTimers() {
    this._clearTimer('_originTimer');
    this._clearTimer('_joinTimer');
    this._clearTimer('_claimTimer');
  }

  cleanup() {
    this._gen += 1;
    this._clearTimers();
    this._claiming = false;
    this._dirReady = false;
    this._backlog = [];
    const conns = [...this.conns.values()];
    this.conns.clear();
    const dirs = [...this.dirConns];
    this.dirConns.clear();
    const hc = this.hostConn;
    const oc = this._originConn;
    const tc = this._tryConn;
    this.hostConn = null;
    this._originConn = null;
    this._tryConn = null;
    for (const c of new Set([...conns, ...dirs, hc, oc, tc])) {
      if (c) { try { c.close(); } catch (e) {} }
    }
    const p = this.peer;
    this.peer = null;
    if (p) { try { p.destroy(); } catch (e) {} }
    this.rooms = [];
    this.roomId = null;
  }

  stop() {
    this.cleanup();
    this.slot = null;
    this.setRole('idle');
  }

  // Клиент потерял хоста комнаты: закрываем сеть и становимся самостоятельным
  // локальным соло-хостом (остальные клиенты делают то же).
  loseHost() {
    if (this.role !== 'client') return;
    this.cleanup();
    this.slot = 0;
    this.setRole('solo', 0);
    this.emit('host-lost');
  }

  detach() {
    if (this.role === 'idle' || this.role === 'solo') return;
    this.cleanup();
    this.slot = 0;
    this.setRole('solo', 0);
  }

  // Публичный запуск: подключаемся к оригиналу, а если его нет — пытаемся
  // занять его статический ID. Проигравший гонку уходит в соло.
  start() {
    if (this.role === 'origin' || this.role === 'host' || this.role === 'client' || this.role === 'boot') return;
    this.cleanup();
    this.slot = null;
    if (typeof globalThis.Peer !== 'function') { this.setRole('offline'); return; }
    this.setRole('boot');
    this._startVisitor(this._gen);
  }

  _fallbackSolo(gen) {
    if (gen !== this._gen) return;
    this.cleanup();
    this.slot = 0;
    this.setRole('solo', 0);
  }

  // ---------- Посетитель ----------

  _startVisitor(gen) {
    let p;
    try { p = new globalThis.Peer({ debug: 0 }); }
    catch (e) { this._fallbackSolo(gen); return; }
    this.peer = p;
    this._originTimer = setTimeout(() => {
      if (gen === this._gen && this.role === 'boot' && !this._claiming && !this._dirReady) this._originFailed(gen);
    }, 6000);
    p.on('open', () => {
      if (gen !== this._gen) return;
      this._clearTimer('_originTimer');
      this._openOriginConn(gen, p);
    });
    p.on('error', () => {
      if (gen !== this._gen) return;
      if (this.role === 'boot' && !this._claiming) this._originFailed(gen);
    });
  }

  _openOriginConn(gen, p) {
    let c;
    try { c = p.connect(this.originId, { reliable: false }); }
    catch (e) { this._originFailed(gen); return; }
    this._originConn = c;
    this._originTimer = setTimeout(() => {
      if (gen === this._gen && this.role === 'boot' && !this._claiming && !this._dirReady) this._originFailed(gen);
    }, 5000);
    c.on('open', () => {
      if (gen !== this._gen) return;
      try { c.send({ t: 'hello', v: 2 }); } catch (e) {}
    });
    c.on('data', (d) => {
      if (gen !== this._gen || !d || typeof d !== 'object') return;
      this._onOriginData(gen, p, c, d);
    });
    const lost = () => {
      if (gen !== this._gen) return;
      const wasHost = this.hostConn === c;
      if (this._originConn === c) this._originConn = null;
      if (wasHost) { this.loseHost(); return; }
      // Пока не начали справочный разговор — считаем, что оригинала нет.
      if (this.role === 'boot' && !this._dirReady && !this._claiming) this._originFailed(gen);
    };
    c.on('close', lost);
    c.on('error', lost);
  }

  _onOriginData(gen, p, c, d) {
    if (gen !== this._gen) return;
    if (this.hostConn === c) {
      this.emit('message', { slot: this.slot, msg: d });
      return;
    }
    if (d.t === 'wel') {
      if (this.role === 'boot') this._acceptClient(gen, p, c, d, null, this.originId);
      return;
    }
    if (d.t === 'dir') {
      this._dirReady = true;
      this._clearTimer('_originTimer');
      try { c.send({ t: 'find' }); } catch (e) { this._fallbackSolo(gen); }
      return;
    }
    if (d.t === 'go') {
      this._dirReady = true;
      this._clearTimer('_originTimer');
      this._joinTarget(gen, p, c, d.hostId);
      return;
    }
    if (d.t === 'newroom') {
      this._dirReady = true;
      this._clearTimer('_originTimer');
      this._becomeSubHost(gen, d.roomId);
      return;
    }
    if (d.t === 'reject') {
      this._fallbackSolo(gen);
      return;
    }
    // Неупорядоченный канал: снапшот мог прийти раньше wel — не теряем.
    if (this._backlog.length < 64) this._backlog.push(d);
  }

  _joinTarget(gen, p, originConn, hostId) {
    if (gen !== this._gen) return;
    let conn;
    try { conn = p.connect(hostId, { reliable: false }); }
    catch (e) { this._targetFailed(gen, originConn, hostId); return; }
    this._tryConn = conn;
    let welcomed = false;
    let failed = false;
    const failTarget = () => {
      if (gen !== this._gen || welcomed || failed) return;
      failed = true;
      this._clearTimer('_joinTimer');
      if (this._tryConn === conn) this._tryConn = null;
      try { conn.close(); } catch (e) {}
      this._targetFailed(gen, originConn, hostId);
    };
    this._joinTimer = setTimeout(failTarget, 6000);
    conn.on('open', () => {
      if (gen !== this._gen) return;
      try { conn.send({ t: 'hello', v: 2 }); } catch (e) {}
    });
    conn.on('data', (d) => {
      if (gen !== this._gen || !d || typeof d !== 'object') return;
      if (!welcomed) {
        if (d.t === 'wel') {
          welcomed = true;
          this._clearTimer('_joinTimer');
          this._acceptClient(gen, p, conn, d, originConn, hostId);
        } else if (d.t === 'reject') {
          failTarget();
        } else if (this._backlog.length < 64) {
          this._backlog.push(d);
        }
        return;
      }
      if (this.hostConn === conn) this.emit('message', { slot: this.slot, msg: d });
    });
    conn.on('close', () => {
      if (welcomed) { if (this.hostConn === conn) this.loseHost(); }
      else failTarget();
    });
    conn.on('error', () => {
      if (welcomed) { if (this.hostConn === conn) this.loseHost(); }
      else failTarget();
    });
  }

  _targetFailed(gen, originConn, hostId) {
    if (gen !== this._gen) return;
    this._backlog = [];
    if (originConn && originConn.open) {
      try { originConn.send({ t: 'find', failed: hostId }); }
      catch (e) { this._fallbackSolo(gen); }
    } else {
      this._fallbackSolo(gen);
    }
  }

  _acceptClient(gen, p, conn, d, originConn, roomId) {
    if (gen !== this._gen) return;
    this._clearTimers();
    this._dirReady = true;
    this.peer = p;
    this.hostConn = conn;
    this._tryConn = null;
    this.roomId = roomId;
    this.slot = d.slot | 0;
    if (this._originConn === conn) this._originConn = null;
    this.setRole('client', d.slot | 0);
    if (originConn && originConn !== conn) {
      if (this._originConn === originConn) this._originConn = null;
      try { originConn.close(); } catch (e) {}
    }
    const buffered = this._backlog.splice(0).filter((m) => m && m.t !== 'wel');
    for (const m of buffered) this.emit('message', { slot: this.slot, msg: m });
  }

  // ---------- Оригинальный хост / новый хост комнаты ----------

  _originFailed(gen) {
    if (gen !== this._gen || this._claiming) return;
    this._clearTimers();
    const old = this.peer;
    this.peer = null;
    this._originConn = null;
    this._tryConn = null;
    if (old) { try { old.destroy(); } catch (e) {} }
    this._claimOrigin(gen);
  }

  // Гонка за статический ID: выиграл — новый оригинал, проиграл — соло.
  _claimOrigin(gen) {
    if (gen !== this._gen) return;
    this._clearTimers();
    this._claiming = true;
    let p;
    try { p = new globalThis.Peer(this.originId, { debug: 0 }); }
    catch (e) { this._claiming = false; this._fallbackSolo(gen); return; }
    this.peer = p;
    let done = false;
    this._claimTimer = setTimeout(() => {
      if (done || gen !== this._gen) return;
      done = true;
      this._claiming = false;
      this._fallbackSolo(gen);
    }, 8000);
    p.on('open', () => {
      if (done || gen !== this._gen) { try { p.destroy(); } catch (e) {} return; }
      done = true;
      this._claiming = false;
      this._clearTimers();
      this._becomeRoomHost(p, 'origin');
    });
    p.on('error', () => {
      if (done || gen !== this._gen) return;
      done = true;
      this._claiming = false;
      this._clearTimers();
      this._fallbackSolo(gen);
    });
  }

  // Оригинал выдал UUID: бросаем анонимный peer и открываем новый Peer(uuid).
  _becomeSubHost(gen, uuid) {
    if (gen !== this._gen) return;
    this._clearTimers();
    const oldPeer = this.peer;
    this.peer = null;
    if (this._originConn) {
      const oc = this._originConn;
      this._originConn = null;
      try { oc.close(); } catch (e) {}
    }
    this._tryConn = null;
    this._backlog = [];
    if (oldPeer) { try { oldPeer.destroy(); } catch (e) {} }
    this._claiming = true;
    let p;
    try { p = new globalThis.Peer(uuid, { debug: 0 }); }
    catch (e) { this._claiming = false; this._fallbackSolo(gen); return; }
    this.peer = p;
    this.roomId = uuid;
    let done = false;
    this._claimTimer = setTimeout(() => {
      if (done || gen !== this._gen) return;
      done = true;
      this._claiming = false;
      this._fallbackSolo(gen);
    }, 8000);
    p.on('open', () => {
      if (done || gen !== this._gen) { try { p.destroy(); } catch (e) {} return; }
      done = true;
      this._claiming = false;
      this._clearTimers();
      this._becomeRoomHost(p, 'host');
    });
    p.on('error', () => {
      if (done || gen !== this._gen) return;
      done = true;
      this._claiming = false;
      this._clearTimers();
      this._fallbackSolo(gen);
    });
  }

  _becomeRoomHost(p, role) {
    this.peer = p;
    this.roomId = p.id || (role === 'origin' ? this.originId : this.roomId);
    this.slot = 0;
    this.conns.clear();
    this.dirConns.clear();
    this.rooms = [];
    this._claiming = false;
    this._dirReady = false;
    this._backlog = [];
    p.on('connection', (c) => this._incoming(c));
    // Потерю сигнального сокета у хоста не драматизируем: уже установленные
    // P2P-соединения продолжают работать. Клиенты заметят уход хоста по
    // закрытию DataConnection или остановке heartbeat.
    p.on('error', () => {});
    this.setRole(role, 0);
  }

  _freeSlot() {
    for (let s = 1; s < this.maxPlayers; s += 1) {
      if (!this.conns.has(s)) return s;
    }
    return null;
  }

  _acceptPlayer(c, slot) {
    this.conns.set(slot, c);
    c._coopSlot = slot;
    try { c.send({ t: 'wel', slot, maxPlayers: this.maxPlayers, roomId: this.roomId }); } catch (e) {}
    this.emit('peer-join', { slot });
  }

  _newRoomId() {
    const rnd = Math.random().toString(36).slice(2, 10);
    return `${this.originId}-r-${rnd}`;
  }

  // Справочный запрос к оригиналу: найти свободную комнату или выдать UUID.
  _dirMessage(c, d) {
    if (!d || d.t !== 'find') return;
    if (typeof d.failed === 'string') {
      const bad = this.rooms.find((r) => r.id === d.failed);
      if (bad) bad.used = this.maxPlayers;
    }
    let room = this.rooms.find((r) => r.used < this.maxPlayers);
    if (!room) {
      const id = this._newRoomId();
      room = { id, used: 1 }; // сам новый хост занимает первый слот
      this.rooms.push(room);
      try { c.send({ t: 'newroom', roomId: id }); } catch (e) {}
      return;
    }
    room.used += 1;
    try { c.send({ t: 'go', roomId: room.id, hostId: room.id }); } catch (e) {}
  }

  _incoming(c) {
    let slot = null;
    let dir = false;
    let closed = false;
    const drop = () => {
      if (closed) return;
      closed = true;
      if (slot !== null && this.conns.get(slot) === c) {
        this.conns.delete(slot);
        this.emit('peer-leave', { slot });
      }
      this.dirConns.delete(c);
    };
    c.on('data', (d) => {
      if (!d || typeof d !== 'object') return;
      if (this.role !== 'origin' && this.role !== 'host') return;
      if (slot !== null) { this.emit('message', { slot, msg: d }); return; }
      if (dir) { if (this.role === 'origin') this._dirMessage(c, d); return; }
      if (d.t !== 'hello') return;

      if (this.role === 'origin') {
        const free = this._freeSlot();
        if (free === null) {
          // Комната 0 заполнена — это справочный посетитель, а не игрок.
          dir = true;
          this.dirConns.add(c);
          try { c.send({ t: 'dir' }); } catch (e) {}
          return;
        }
        slot = free;
        this._acceptPlayer(c, free);
        return;
      }

      // Обычный хост новой комнаты: все подключения — только игроки.
      const free = this._freeSlot();
      if (free === null) {
        try { c.send({ t: 'reject', reason: 'full' }); } catch (e) {}
        setTimeout(() => { try { c.close(); } catch (e) {} }, 100);
        return;
      }
      slot = free;
      this._acceptPlayer(c, free);
    });
    c.on('close', drop);
    c.on('error', drop);
  }

  send(obj) {
    if (this.hostConn && this.hostConn.open) {
      try { this.hostConn.send(obj); } catch (e) {}
    }
  }

  broadcast(obj) {
    for (const c of this.conns.values()) {
      if (c.open) { try { c.send(obj); } catch (e) {} }
    }
  }
}
