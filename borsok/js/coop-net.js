// Минимальный транспорт кооп-теста НООМАТ: одна общая комната до 3 человек.
// Первый, кто занял статический PeerJS-ID, — хост. Остальные подключаются к нему
// и получают слот 1 или 2. Если хост исчезает, клиент не переизбирает комнату,
// а отделяется и продолжает игру один (см. host-lost в main.js).
//
// Модуль ничего не знает об игре: он только доставляет объекты и события.

export class CoopNet {
  constructor({ roomId, maxPlayers = 3, onEvent = () => {} }) {
    this.roomId = roomId;
    this.maxPlayers = maxPlayers;
    this.onEvent = onEvent;
    this.role = 'idle'; // idle | boot | host | client | solo | full | offline
    this.slot = null;
    this.peer = null;
    this.hostConn = null;
    this.conns = new Map(); // host: slot -> DataConnection
    this._gen = 0;
    this._claimTries = 0;
    this._retryTimer = null;
    this._joinTimer = null;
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

  cleanup() {
    this._gen += 1;
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    if (this._joinTimer) { clearTimeout(this._joinTimer); this._joinTimer = null; }
    const conns = [...this.conns.values()];
    this.conns.clear();
    for (const c of conns) { try { c.close(); } catch (e) {} }
    if (this.hostConn) { const c = this.hostConn; this.hostConn = null; try { c.close(); } catch (e) {} }
    if (this.peer) { const p = this.peer; this.peer = null; try { p.destroy(); } catch (e) {} }
  }

  stop() {
    this.cleanup();
    this.slot = null;
    this.setRole('idle');
  }

  // Клиент потерял хоста: закрываем сеть и становимся самостоятельным
  // локальным хостом (без общей комнаты — остальные клиенты делают то же).
  loseHost() {
    if (this.role !== 'client' && this.role !== 'boot') return;
    const wasClient = this.role === 'client';
    this.cleanup();
    if (!wasClient) {
      // Не смогли даже войти в чужую комнату — это не потеря хоста, а
      // неудачная попытка. main.js решит, пробовать ли следующий слот.
      this.slot = null;
      this.setRole('offline');
      return;
    }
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

  start(roomId = this.roomId) {
    if (this.role === 'host' || this.role === 'client' || this.role === 'boot') return;
    this.cleanup();
    this.roomId = roomId;
    this.slot = null;
    if (typeof globalThis.Peer !== 'function') { this.setRole('offline'); return; }
    this._claimTries = 0;
    this.setRole('boot');
    this._claim(this._gen);
  }

  _claim(gen) {
    if (gen !== this._gen) return;
    let p;
    try { p = new globalThis.Peer(this.roomId, { debug: 0 }); }
    catch (err) { this._claimFailed(gen); return; }
    this.peer = p;
    let done = false;
    p.on('open', () => {
      if (done || gen !== this._gen) { try { p.destroy(); } catch (e) {} return; }
      done = true;
      this._becomeHost(p);
    });
    p.on('error', (err) => {
      if (done || gen !== this._gen) return;
      done = true;
      if (this.peer === p) this.peer = null;
      try { p.destroy(); } catch (e) {}
      if (err && err.type === 'unavailable-id') this._join(gen);
      else this._claimFailed(gen);
    });
  }

  _claimFailed(gen) {
    if (gen !== this._gen) return;
    this._claimTries += 1;
    if (this._claimTries >= 5) { this.setRole('offline'); return; }
    this._retryTimer = setTimeout(() => { this._retryTimer = null; this._claim(gen); }, 500 + Math.random() * 500);
  }

  _becomeHost(p) {
    this.peer = p;
    this.slot = 0;
    this.conns.clear();
    this.setRole('host', 0);
    p.on('connection', (c) => this._incoming(c));
    // Потерю сигнального сокета у хоста не драматизируем: уже установленные
    // P2P-соединения продолжают работать. Клиенты заметят уход хоста по
    // закрытию DataConnection или остановке heartbeat.
    p.on('error', () => {});
  }

  _incoming(c) {
    let slot = null;
    c.on('data', (d) => {
      if (!d || typeof d !== 'object') return;
      if (this.role !== 'host') return;
      if (slot === null) {
        if (d.t !== 'hello') return;
        let free = null;
        for (let s = 1; s < this.maxPlayers; s += 1) {
          if (!this.conns.has(s)) { free = s; break; }
        }
        if (free === null) {
          try { c.send({ t: 'reject', reason: 'full' }); } catch (e) {}
          setTimeout(() => { try { c.close(); } catch (e) {} }, 100);
          return;
        }
        slot = free;
        this.conns.set(slot, c);
        c._coopSlot = slot;
        try { c.send({ t: 'wel', slot, maxPlayers: this.maxPlayers, roomId: this.roomId }); } catch (e) {}
        this.emit('peer-join', { slot });
        return;
      }
      this.emit('message', { slot, msg: d });
    });
    const drop = () => {
      if (slot !== null && this.conns.get(slot) === c) {
        this.conns.delete(slot);
        this.emit('peer-leave', { slot });
      }
    };
    c.on('close', drop);
    c.on('error', drop);
  }

  _join(gen) {
    let p;
    try { p = new globalThis.Peer({ debug: 0 }); }
    catch (err) { this.setRole('offline'); return; }
    this.peer = p;
    let conn = null;
    let welcomed = false;
    const backlog = [];
    p.on('open', () => {
      if (gen !== this._gen) return;
      // Быстрый канал: неупорядоченная доставка (ordered:false у DataChannel).
      // Для мини-игры свежий снапшот важнее строгого порядка: старые снимки
      // отбрасываются по seq, ввод — по своему seq. Потери SCTP всё ещё
      // ретранслирует (это не maxRetransmits:0), но нет HOL-блокировки.
      try { conn = p.connect(this.roomId, { reliable: false }); }
      catch (err) { this.loseHost(); return; }
      this.hostConn = conn;
      this._joinTimer = setTimeout(() => { if (gen === this._gen && !welcomed) this.loseHost(); }, 9000);
      conn.on('open', () => {
        if (gen !== this._gen) return;
        try { conn.send({ t: 'hello', v: 1 }); } catch (e) {}
      });
      conn.on('data', (d) => {
        if (gen !== this._gen || !d || typeof d !== 'object') return;
        if (!welcomed) {
          if (d.t === 'wel') {
            welcomed = true;
            if (this._joinTimer) { clearTimeout(this._joinTimer); this._joinTimer = null; }
            this.setRole('client', d.slot | 0);
            // Неупорядоченный канал: первый снапшот/heartbeat мог прийти
            // раньше wel. Не теряем их — обрабатываем после приветствия.
            for (const buffered of backlog.splice(0)) this.emit('message', { slot: this.slot, msg: buffered });
          } else if (d.t === 'reject') {
            this.cleanup();
            this.setRole('full');
          } else if (backlog.length < 64) {
            backlog.push(d);
          }
          return;
        }
        this.emit('message', { slot: this.slot, msg: d });
      });
      const lost = () => {
        if (gen !== this._gen || this.hostConn !== conn) return;
        if (welcomed) this.loseHost();
        else { this.cleanup(); this.setRole('offline'); }
      };
      conn.on('close', lost);
      conn.on('error', lost);
    });
    p.on('error', (err) => {
      if (gen !== this._gen) return;
      if (this.role === 'boot') {
        this.loseHost();
      }
    });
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
