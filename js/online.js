/* Same-Wi-Fi and public lobbies share a protocol, with independent room/session
 * namespaces. Offline play never depends on a successful server connection. */
(function () {
  'use strict';
  const GD = window.GD, $ = id => document.getElementById(id);
  const LABEL = { lan: '同一 Wi-Fi', public: '线上对局' };
  const ENTRY_HINT = m => m === 'lan' ? '线上对局 → 面板里点「同一 Wi-Fi」' : '线上对局';
  const DEFAULT_PUBLIC_SERVER = 'https://guandan-online-x50v.onrender.com';
  const PREFS = 'gd-online-preferences-v1', SESSIONS = 'gd-online-sessions-v1';
  /* 暗号只是六位房号的助记显示层，不参与校验、存档或联机协议。 */
  const CODE_WORDS = ['春风十里', '花好月圆', '一帆风顺', '万事如意', '喜上眉梢', '好运连连',
    '旗开得胜', '马到成功', '步步高升', '阖家欢喜', '福星高照', '顺风顺水',
    '金玉满堂', '心想事成', '乐在其中', '其乐融融', '鸿运当头', '锦上添花',
    '满载而归', '一团和气', '相得益彰', '稳操胜券', '喜气洋洋', '和和美美'];
  const WECHAT = typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent || '');
  const reduceMotion = () => typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const formatCode = code => String(code || '').slice(0, 3) + ' ' + String(code || '').slice(3);
  const codeWord = code => CODE_WORDS[(Number(String(code).slice(0, 2)) + wordVariant) % CODE_WORDS.length];
  const announce = text => { const el = $('onlineAnnouncer'); if (el) el.textContent = text; };
  let hooks, socket = null, mode = 'lan', server = '', current = null, session = null;
  let wordVariant = 0, pendingSeatFlips = [], autoJoinTimer = null, paintCode = () => {};
  let cancelConnection = null;
  let busy = false, connecting = false, connected = false, config = null, appliedRevision = -1, generation = 0;
  const read = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  const sessionKey = () => mode + ':' + server;
  const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  /* 把干巴巴的报错换成人格化文案，并给一个不进 Tab 循环的等价动作。 */
  const FRIENDLY_ERRORS = [
    { re: /游戏版本不一致/, text: '页面还是旧的，刷新一下就能一起玩。', action: '刷新页面',
      run: () => { if (typeof location.reload === 'function') location.reload(); } },
    { re: /房间不存在|已过期/, text: '这桌已经散了，要不重开一桌？', action: '帮我开一桌',
      run: () => enter('room:create') },
    { re: /座位恢复凭据|房间已过期/, text: '上次的座位已经失效了，重新开一桌吧。', action: '帮我开一桌',
      run: () => enter('room:create') },
    { re: /已经坐满/, text: '这桌坐满了，问问房主能不能换个位置？' },
    { re: /服务没有响应|无法连接服务|连接已断开|网络/, text: '牌桌那边没回应，稍等一下再试试。',
      action: '再试一次', run: () => enter('room:join') },
    { re: /该座位已在另一个页面|座位已由另一个页面/, text: '这个座位已经在别的页面打开了，关掉那边的再来。' },
  ];
  function status(text, error = false) {
    const el = $('onlineStatus'); if (!el) return;
    el.textContent = '';
    el.classList.toggle('is-error', error);
    el.classList.remove('is-waiting');
    const match = error ? FRIENDLY_ERRORS.find(item => item.re.test(text)) : null;
    el.append(document.createTextNode(match ? match.text : text));
    if (match?.action) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'online-status-action';
      button.tabIndex = -1; button.textContent = match.action;
      button.setAttribute('aria-label', match.action);
      button.onclick = () => match.run();
      el.append(button);
    }
  }
  function waiting(text) { status(text); $('onlineStatus')?.classList.add('is-waiting'); }
  function normalizeServer(value) {
    let url;
    try { url = new URL(value.trim()); } catch { throw new Error('请输入完整的服务地址，例如 http://192.168.1.8:8897'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('服务地址需要使用 http:// 或 https://');
    if (location.protocol === 'https:' && url.protocol === 'http:') throw new Error('当前页面使用 HTTPS，请直接打开局域网电脑提供的 HTTP 链接，或连接 HTTPS 服务');
    if (mode === 'public' && url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('线上服务请使用 HTTPS 地址；本机测试可以使用 localhost');
    return url.origin;
  }
  async function detectConfig() {
    if (config) return config;
    if (!/^https?:$/.test(location.protocol)) return null;
    try {
      const response = await fetch('/api/online/config', { signal: AbortSignal.timeout(2000) });
      if (response.ok) config = await response.json();
    } catch { /* A static/offline frontend can connect to a separately hosted service. */ }
    return config;
  }
  function updateResume() {
    const prefs = read(PREFS), saved = read(SESSIONS);
    let origin;
    try { origin = new URL($('onlineServer').value).origin; } catch {}
    $('btnOnlineResume').classList.toggle('hidden', !saved[mode + ':' + origin]);
    if (!$('onlineNickname').value) $('onlineNickname').value = prefs.nickname || '';
  }
  function rememberSession(received) {
    session = received;
    const sessions = read(SESSIONS); sessions[sessionKey()] = session;
    if (!write(SESSIONS, sessions)) status('浏览器无法保存重连凭据，请保持当前页面打开', true);
    try {
      const url = new URL(location.href);
      url.searchParams.set('online', mode); url.searchParams.set('room', session.code);
      if (server !== location.origin) url.searchParams.set('server', server); else url.searchParams.delete('server');
      history.replaceState(null, '', url);
    } catch { /* file:// can still use the explicit resume button. */ }
  }
  async function open(nextMode) {
    if (current && nextMode !== mode) { hooks.toast('请先退出当前房间，再切换在线模式'); return; }
    mode = nextMode;
    $('onlineOverlay').classList.remove('hidden');
    $('onlineTitle').textContent = LABEL[mode];
    $('onlineDescription').textContent = mode === 'lan'
      ? '连接同一 Wi-Fi 下的电脑，输入房间号一起玩。'
      : '连接线上服务，与不同网络下的朋友一起玩。';
    $('onlineSetupHint').textContent = mode === 'lan'
      ? '建房前，在一台电脑双击「局域网联机.command」，把显示的 Wi-Fi 地址发给朋友。'
      : '线上服务地址已自动填写，通常无需修改。填写昵称和六位房间号即可加入好友房间。';
    /* 面板里只留一个切换小按钮：当前模式的「另一边」入口，避免首页出现第二个大按钮 */
    const miniTarget = mode === 'lan' ? 'public' : 'lan';
    const mini = $('btnOnlineLan');
    if (mini) {
      mini.dataset.onlineMode = miniTarget;
      mini.textContent = miniTarget === 'lan' ? '同一 Wi-Fi' : '切回线上对局';
      mini.title = miniTarget === 'lan' ? '同一 Wi-Fi 下面对面开桌' : '回到线上对局，与异地好友一起玩';
    }
    $('onlineModeCurrent').textContent = mode === 'lan' ? '同一 Wi-Fi · 面对面' : '线上对局 · 异地好友';
    document.querySelectorAll('[data-online-mode]').forEach(b => { b.disabled = !!current; });
    if (!current) {
      const prefs = read(PREFS), info = await detectConfig();
      const savedName = prefs.nickname || '';
      $('onlineNickname').value = savedName;
      $('onlineNameEcho').textContent = savedName;
      $('onlineNameRow').classList.toggle('is-editing', !savedName);
      const query = new URLSearchParams(location.search);
      const queryServer = query.get('online') === mode ? query.get('server') : '';
      $('onlineServer').value = queryServer || prefs[mode + 'Server'] ||
        (info?.modes?.includes(mode) ? (mode === 'public' && info.publicUrl ? info.publicUrl : location.origin) : '') ||
        (mode === 'public' ? DEFAULT_PUBLIC_SERVER : '');
      $('onlineServer').placeholder = mode === 'lan' ? 'http://192.168.1.8:8897' : 'https://你的联机服务域名';
      if (query.get('online') === mode) $('onlineRoomCode').value = query.get('room') || '';
      paintCode();
      status(savedName ? '输入房号就能加入，或点「开一桌」自己当房主。' : '先起个名字，再开一桌或输入房号加入。');
    }
    renderLobby(); updateResume();
    (current ? $('btnOnlineBack') : ($('onlineNameRow').classList.contains('is-editing') ? $('onlineNickname') : $('onlineRoomCode'))).focus();
  }
  function celebrateStart() {
    if (reduceMotion()) { hooks.toast('人齐，开局！'); return; }
    const layer = document.createElement('div');
    layer.className = 'start-celebration';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = '<span>3</span><span>2</span><span>1</span><b>开局</b>';
    (document.body || $('app'))?.append(layer);
    setTimeout(() => layer.remove(), 1600);
    hooks.toast('人齐，开局！');
  }
  function apply(snapshot) {
    if (!snapshot || snapshot.protocol !== GD.onlineView.PROTOCOL || snapshot.version !== GD.VERSION) {
      status('游戏版本不一致，请关闭旧页面后重新打开', true); return;
    }
    if (snapshot.room.mode !== mode || (current && snapshot.room.code !== current.room.code)) return;
    if (snapshot.room.revision < appliedRevision) return;
    const firstGame = !!snapshot.game && !current?.game;
    if (!current) $('onlineInviteLink').classList.add('hidden');
    const fresh = snapshot.room.revision > appliedRevision;
    const previousSeats = current?.room?.seats?.map(p => p?.id || null);
    const nextSeats = snapshot.room.seats.map(p => p?.id || null);
    if (previousSeats && fresh) {
      pendingSeatFlips = nextSeats.map((id, seat) => id && id !== previousSeats[seat] ? seat : -1).filter(seat => seat >= 0);
      if (pendingSeatFlips.length) {
        const names = pendingSeatFlips.map(seat => `${['南', '东', '北', '西'][seat]} · ${snapshot.room.seats[seat].nickname}`).join('、');
        announce('有人入座：' + names);
        try { GD.sound?.play('deal'); } catch {}
      }
    } else pendingSeatFlips = [];
    current = snapshot; appliedRevision = snapshot.room.revision;
    if (snapshot.game && fresh) hooks.receive(snapshot);
    if (firstGame) { $('onlineOverlay').classList.add('hidden'); celebrateStart(); }
    renderLobby(); renderHud();
    if (snapshot.room.persistenceError) status('当前服务无法保存进度，请联系房主；本桌仍可继续', true);
  }
  function renderHud() {
    const hud = $('onlineHud');
    hud.classList.toggle('hidden', !current?.game);
    const changed = document.body.classList.contains('online-game') !== !!current?.game;
    document.body.classList.toggle('online-game', !!current?.game);
    if (changed) window.dispatchEvent(new Event('gd:online-mode'));
    if (!current?.game) return;
    hud.textContent = `${LABEL[mode]} · ${current.room.code} · ${connected ? '房间' : '重连中'}`;
    hud.classList.toggle('is-offline', !connected);
    hud.title = connected ? '查看房间、复制邀请或退出' : '正在恢复连接，暂时不能提交操作';
    updateNextButtons(); hooks.refresh();
  }
  function updateNextButtons() {
    if (!current?.game) return;
    const room = current.room, mine = room.seats[room.ownSeat];
    const waiting = room.seats.filter(p => p.id && p.connected && !p.autoPilot && !p.nextReady).length;
    const text = mine.nextReady ? `已准备 · 等待 ${waiting} 人` : '准备下一局';
    for (const name of ['btnSettleNext', 'btnPracticeAgain', 'btnMatchRestart']) {
      const button = $(name); if (!button) continue;
      button.textContent = text; button.disabled = mine.nextReady || busy || !connected;
    }
    if (current.game.mode === 'practice') $('btnPracticeAgain').classList.add('hidden');
  }
  function renderLobby() {
    if (!hooks) return;
    const room = current?.room, mine = room?.seats[room.ownSeat], host = mine?.isHost;
    $('onlineConnectForm').classList.toggle('hidden', !!room);
    $('onlineRoom').classList.toggle('hidden', !room);
    $('onlineTabs').classList.toggle('hidden', !!room);
    $('onlineDescription').classList.toggle('hidden', !!room);
    $('btnOnlineBack').textContent = current?.game ? '回牌桌' : '返回首页';
    document.querySelectorAll('[data-online-request]').forEach(button => { button.disabled = busy || connecting; });
    if (!room) return;
    $('onlineCode').textContent = formatCode(room.code);
    $('onlineCodeWord').textContent = codeWord(room.code);
    $('onlineRoomMode').textContent = LABEL[room.mode];
    const seats = $('onlineSeats'); seats.replaceChildren();
    const directions = ['南', '东', '北', '西'];
    const humans = room.seats.filter(p => p.id).length;
    const emptyText = humans >= 3 ? '就差你了，牌都洗好了' : humans === 2 ? '还差两位搭子' : '点击入座 · 开局时电脑补位';
    room.seats.forEach(p => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'online-seat seat-position-' + p.seat;
      button.dataset.seat = p.seat;
      button.classList.toggle('is-mine', p.seat === room.ownSeat);
      button.classList.toggle('is-ready', p.ready);
      button.classList.toggle('is-new', pendingSeatFlips.includes(p.seat));
      const removable = host && p.id && !p.connected && !room.started;
      button.disabled = (!removable && !!p.id) || !!room.started || busy;
      const title = document.createElement('strong');
      title.textContent = `${directions[p.seat]} · ${p.nickname}${p.seat === room.ownSeat ? '（你）' : ''}`;
      button.title = title.textContent;
      const detail = document.createElement('span');
      detail.textContent = p.id ? `${p.isHost ? '房主 · ' : ''}${!p.connected ? (removable ? '已掉线 · 点击移除' : '已掉线') : room.started ? (p.autoPilot ? '托管中' : '对局中') : p.ready ? '已准备' : '未准备'}` :
        room.started ? '自动出牌' : emptyText;
      button.append(title, detail); button.onclick = () => request(removable ? 'room:remove' : 'room:seat', { seat: p.seat }); seats.append(button);
    });
    pendingSeatFlips = [];
    $('onlineOptions').classList.toggle('hidden', room.started);
    for (const [name, value] of [['onlineGameMode', room.options.gameMode], ['onlineDifficulty', room.options.difficulty], ['onlineTurnSeconds', String(room.options.turnSeconds)]]) {
      $(name).value = value; $(name).disabled = !host || busy;
    }
    $('onlinePartnerView').checked = room.options.partnerView;
    $('onlinePartnerView').disabled = !host || busy;
    $('btnOnlineReady').classList.toggle('hidden', room.started);
    $('btnOnlineReady').textContent = mine.ready ? '取消准备' : '我准备好了';
    $('btnOnlineReady').disabled = busy || !connected;
    $('btnOnlineStart').classList.toggle('hidden', !host || room.started);
    $('btnOnlineStart').disabled = busy || !connected || !room.seats.filter(p => p.id).every(p => p.ready && p.connected);
    $('btnOnlineTable').classList.toggle('hidden', !room.started);
    $('onlineRoomHint').textContent = room.started
      ? '牌局正在进行。打开房间或设置不会暂停其他玩家；退出后该座位由电脑补位。'
      : '南北一队、东西一队；点击空位换座。真人全部准备后由房主开局，空位由电脑补齐。';
    if (room.storage === 'ephemeral') $('onlineRoomHint').textContent += ' 当前服务重启后需要重新开桌，刷新页面仍可恢复座位。';
  }
  async function request(kind, data = {}) {
    if (busy) return null;
    if (!socket?.connected) { status('尚未连接服务，请检查地址或等待重连', true); hooks.toast('连接尚未恢复'); return null; }
    const message = { protocol: GD.onlineView.PROTOCOL, version: GD.VERSION, requestId: id(), kind,
      matchId: current?.game?.matchId, handId: current?.game?.handId,
      expectedRevision: current?.room?.revision, ...data };
    const requestSocket = socket, ticket = generation;
    busy = true; renderLobby(); renderHud();
    try {
      let response;
      try { response = await requestSocket.timeout(6000).emitWithAck('request', message); }
      catch (error) {
        // Only repeat game commands with the SAME id. The server persists their
        // result, so a lost acknowledgement cannot produce a second move.
        if (!kind.startsWith('game:') || !requestSocket.connected || ticket !== generation) throw error;
        response = await requestSocket.timeout(6000).emitWithAck('request', message);
      }
      if (ticket !== generation) return null;
      if (response.session) rememberSession(response.session);
      if (response.snapshot) apply(response.snapshot);
      if (!response.ok) { status(response.reason, true); hooks.toast(response.reason); }
      else if (current) status(current.game ? '已同步当前牌桌' : '已加入房间，邀请朋友后准备开局。');
      return response;
    } catch {
      status('服务没有响应，请检查网络；已提交的操作会在同步后确认', true);
      hooks.toast('连接中断或服务没有响应'); return null;
    } finally { if (ticket === generation) { busy = false; renderLobby(); renderHud(); } }
  }
  async function connect(origin, resume = null) {
    cancelConnection?.();
    const ticket = ++generation;
    socket?.removeAllListeners(); socket?.disconnect();
    server = origin; session = resume; current = null; appliedRevision = -1; connected = false;
    waiting(mode === 'public' ? '正在把牌桌叫醒…' : '正在找同一 Wi-Fi 下的牌桌…');
    socket = window.io(server, { reconnection: true, reconnectionDelay: 700, reconnectionDelayMax: 5000,
      timeout: 6000, forceNew: true, transports: ['websocket', 'polling'] });
    const thisSocket = socket;
    thisSocket.on('session', received => { if (ticket === generation) rememberSession(received); });
    thisSocket.on('view', snapshot => { if (ticket === generation) apply(snapshot); });
    thisSocket.on('session:replaced', () => {
      connected = false; session = null; thisSocket.disconnect(); renderHud();
      status('该座位已在另一个页面打开，请关闭重复页面', true); hooks.toast('座位已由另一个页面接管');
    });
    thisSocket.on('disconnect', () => {
      if (ticket !== generation) return;
      connected = false; hooks.connection(false); renderHud(); renderLobby();
      waiting('牌桌暂时没回应，正在重连，座位给你留着…');
    });
    thisSocket.on('connect', async () => {
      if (ticket !== generation) return;
      connected = !session;
      if (session) {
        while (busy && ticket === generation) await new Promise(resolve => setTimeout(resolve, 50));
        if (ticket !== generation || !thisSocket.connected) return;
        const response = await request('session:resume', session);
        if (response && !response.ok) {
          const sessions = read(SESSIONS); delete sessions[sessionKey()]; write(SESSIONS, sessions);
          session = null; current = null; hooks.leave(); renderLobby();
        }
        connected = !!response?.ok;
      }
      hooks.connection(connected); renderLobby(); renderHud();
    });
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        cancelConnection = null;
        thisSocket.off('connect_error', initialError);
        thisSocket.off('disconnect', cancelled);
        error ? reject(error) : resolve();
      };
      const initialError = () => {
        if (ticket !== generation) { finish(new Error('已取消连接')); return; }
        waiting(mode === 'public' ? '正在把牌桌叫醒…首次连接大约一分钟，先别急。' : '正在找同一 Wi-Fi 下的牌桌…确认电脑上已经开了联机服务。');
      };
      const cancelled = reason => { if (reason === 'io client disconnect') finish(new Error('已取消连接')); };
      const timer = setTimeout(() => {
        finish(new Error('无法连接服务。请确认服务已启动，并检查网络与地址。'));
        thisSocket.disconnect();
      }, mode === 'public' ? 90000 : 10000);
      cancelConnection = () => finish(new Error('已取消连接'));
      thisSocket.once('connect', () => finish());
      thisSocket.on('connect_error', initialError);
      thisSocket.on('disconnect', cancelled);
    });
  }
  async function enter(kind) {
    if (busy || connecting) return;
    connecting = true; renderLobby();
    try {
      const rawServer = $('onlineServer').value.trim() || (mode === 'lan' && config?.lanUrls?.length ? config.lanUrls[0] : '');
      const origin = normalizeServer(rawServer);
      const name = $('onlineNickname').value.trim() || read(PREFS).nickname || '';
      if (!name) { status('先给自己起个名字吧', true); $('onlineNickname').focus(); return; }
      $('onlineNickname').value = name;
      const code = $('onlineRoomCode').value.trim();
      if (kind === 'room:join' && !/^\d{6}$/.test(code)) throw new Error('请输入六位房间号');
      const prefs = read(PREFS); prefs.nickname = name; prefs[mode + 'Server'] = origin; write(PREFS, prefs);
      const resume = kind === 'session:resume' ? read(SESSIONS)[mode + ':' + origin] : null;
      if (kind === 'session:resume' && !resume) throw new Error('没有找到可恢复的房间');
      await connect(origin, resume);
      if (!resume) await request(kind, { mode, code, nickname: name,
        options: { difficulty: 'hard' } });
    } catch (error) { if (error.message !== '已取消连接') status(error.message, true); }
    finally { connecting = false; renderLobby(); renderHud(); }
  }
  async function leave() {
    if (current && socket?.connected) {
      const result = await request('room:leave');
      if (!result?.ok) return;
    }
    const sessions = read(SESSIONS); delete sessions[sessionKey()]; write(SESSIONS, sessions);
    generation++; cancelConnection?.(); socket?.removeAllListeners(); socket?.disconnect(); socket = null;
    session = null; current = null; connected = false; busy = false; connecting = false; appliedRevision = -1;
    try {
      const url = new URL(location.href);
      for (const key of ['online', 'room', 'server']) url.searchParams.delete(key);
      history.replaceState(null, '', url);
    } catch {}
    $('onlineOverlay').classList.add('hidden'); hooks.leave(); renderHud();
  }
  function inviteURL() {
    if (!current) return '';
    let origin = server;
    if (mode === 'lan' && ['localhost', '127.0.0.1'].includes(new URL(origin).hostname) && config?.lanUrls?.length) origin = config.lanUrls[0];
    const url = new URL('/join', origin); // The service routes phone invitations to /mobile/.
    url.searchParams.set('online', mode); url.searchParams.set('room', current.room.code);
    return url.href;
  }
  function plainInvite() {
    const code = current?.room?.code || '';
    return `掼蛋房号 ${formatCode(code)}，打开手机版 → ${ENTRY_HINT[mode]} → 输入房号就能加入。`;
  }
  async function writeClipboard(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text); return;
    }
    const field = $('onlineInviteLink');
    field.value = text; field.classList.remove('hidden'); field.select();
    if (typeof document.execCommand !== 'function' || !document.execCommand('copy')) throw new Error('copy');
  }
  async function copyInvite() {
    const text = plainInvite();
    try { await writeClipboard(text); status('房号抄好了，发给搭子吧。'); hooks.toast('房号已复制'); }
    catch {
      const field = $('onlineInviteLink'); field.value = text; field.classList.remove('hidden'); field.select();
      status('长按或选中下方文字复制给朋友。');
    }
  }
  async function copyInviteLink() {
    const link = inviteURL();
    try { await writeClipboard(link); status('邀请链接已复制，非微信场景可以直接打开。'); }
    catch {
      const field = $('onlineInviteLink'); field.value = link; field.classList.remove('hidden'); field.select();
      status('长按或选中下方邀请链接复制。');
    }
  }
  function setupCodeGrid() {
    const grid = $('onlineCodeGrid'), input = $('onlineRoomCode');
    if (!grid || !input) return;
    for (let i = 0; i < 6; i++) {
      const cell = document.createElement('span');
      cell.className = 'online-code-cell is-empty';
      grid.append(cell);
    }
    const paint = () => {
      const value = (input.value || '').replace(/\D/g, '').slice(0, 6);
      if (value !== input.value) input.value = value;
      const active = document.activeElement === input;
      [...grid.children].forEach((cell, i) => {
        cell.textContent = value[i] || '';
        cell.classList.toggle('is-empty', !value[i]);
        cell.classList.toggle('is-active', active && i === Math.min(value.length, 5));
      });
    };
    paintCode = paint;
    const queueJoin = () => {
      clearTimeout(autoJoinTimer);
      if (input.value.length === 6 && !busy && !connecting && !current && $('onlineNickname').value.trim())
        autoJoinTimer = setTimeout(() => enter('room:join'), 420);
    };
    input.addEventListener('input', () => { paint(); queueJoin(); });
    input.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text') || '';
      const match = /room=(\d{6})/.exec(text) || /(\d{3})\s*(\d{3})/.exec(text) || /(\d{6})/.exec(text.replace(/\D/g, ''));
      if (!match) return;
      event.preventDefault();
      input.value = (match[1] + (match[2] || '')).slice(0, 6);
      paint(); queueJoin();
    });
    input.addEventListener('focus', paint);
    input.addEventListener('blur', paint);
    paint();
  }
  function showWechatCard(code, inviteMode) {
    const mask = document.createElement('div');
    mask.id = 'wechatInviteOverlay';
    mask.className = 'overlay wechat-invite-overlay';
    mask.setAttribute('role', 'dialog'); mask.setAttribute('aria-modal', 'true');
    mask.setAttribute('aria-labelledby', 'wechatInviteTitle');
    mask.innerHTML = `<div class="panel wechat-invite-panel">
      <h2 id="wechatInviteTitle">先收好这个房号</h2>
      <p class="wechat-invite-lead">微信里画面会被挤，建议在浏览器里打开，或打开手机版输入房号再玩。</p>
      <div class="room-card-code is-static"><span class="room-card-word">${codeWord(code)}</span><span class="room-card-digits">${formatCode(code)}</span></div>
      <div class="room-card-actions"><button class="btn btn-primary" id="btnWechatCopy">复制房号</button><button class="btn" id="btnWechatDismiss">我知道了</button></div>
      <input id="wechatInviteText" class="online-invite-link hidden" readonly aria-label="房号文本" />
      <p class="online-help">微信里点右上角「···」→「在浏览器打开」，或直接打开已安装的手机版，选「${ENTRY_HINT[inviteMode]}」输入 ${formatCode(code)}。</p>
    </div>`;
    ($('app') || document.body)?.append(mask);
    document.body?.classList.add('wechat-invite-open');
    const text = `掼蛋房号 ${formatCode(code)}，打开手机版 → ${ENTRY_HINT[inviteMode]} → 输入房号就能加入。`;
    $('btnWechatCopy').onclick = async () => {
      try { await writeClipboard(text); $('btnWechatCopy').textContent = '已复制'; }
      catch { const field = $('wechatInviteText'); field.value = text; field.classList.remove('hidden'); field.select(); }
    };
    $('btnWechatDismiss').onclick = () => {
      mask.remove(); document.body?.classList.remove('wechat-invite-open');
    };
  }
  function mount(callbacks) {
    hooks = callbacks;
    const overlay = document.createElement('div'); overlay.id = 'onlineOverlay'; overlay.className = 'overlay online-overlay hidden';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'onlineTitle');
    overlay.innerHTML = `<div class="panel online-panel">
      <header class="online-heading"><div><p class="online-eyebrow">好友牌桌</p><h2 id="onlineTitle">线上对局</h2></div><button class="btn btn-ghost" id="btnOnlineBack">返回首页</button></header>
      <nav id="onlineTabs" class="online-tabs" aria-label="对局模式"><span id="onlineModeCurrent" class="online-mode-current">线上对局 · 异地好友</span><button type="button" class="btn online-mode-mini" id="btnOnlineLan" data-online-mode="lan" title="同一 Wi-Fi 下面对面开桌">同一 Wi-Fi</button></nav>
      <p id="onlineDescription" class="online-description"></p>
      <div id="onlineConnectForm" class="online-connect-form">
        <div id="onlineNameRow" class="online-name-row">
          <label id="onlineNicknameLabel">你的昵称<input id="onlineNickname" maxlength="20" autocomplete="nickname" placeholder="朋友怎么称呼你" /></label>
          <div id="onlineNameSaved" class="online-name-saved"><span id="onlineNameEcho"></span><button type="button" class="btn btn-ghost" id="btnOnlineNameEdit">改名字</button></div>
        </div>
        <details id="onlineMore" class="online-more"><summary>更多 · 服务地址</summary>
          <label>服务地址<input id="onlineServer" type="url" inputmode="url" spellcheck="false" autocomplete="url" /></label>
          <p id="onlineSetupHint" class="online-help"></p>
        </details>
        <button class="btn btn-primary" id="btnOnlineCreate" data-online-request>开一桌</button>
        <div class="online-join-row"><label>房间号<span class="online-code-wrap"><span id="onlineCodeGrid" class="online-code-grid" aria-hidden="true"></span><input id="onlineRoomCode" class="online-code-input" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="六位数字" aria-label="六位房间号，粘贴邀请可自动填入" autocomplete="one-time-code" /></span></label><button class="btn" id="btnOnlineJoin" data-online-request>加入房间</button></div>
        <button class="btn hidden" id="btnOnlineResume" data-online-request>恢复上次房间</button>
      </div>
      <section id="onlineRoom" class="hidden" aria-label="好友房间">
        <div class="room-card">
          <div class="room-card-head"><span id="onlineRoomMode"></span><button type="button" class="btn btn-ghost" id="btnCodeShuffle">换个说法</button></div>
          <button type="button" class="room-card-code" id="onlineCodeCard" aria-label="复制房号"><span class="room-card-word" id="onlineCodeWord"></span><span class="room-card-digits" id="onlineCode"></span></button>
          <div class="room-card-actions"><button class="btn btn-primary" id="btnOnlineInvite">复制房号</button><button class="btn" id="btnOnlineInviteLink">复制链接</button></div>
          <input id="onlineInviteLink" class="online-invite-link hidden" readonly aria-label="邀请内容" />
        </div>
        <div id="onlineSeats" class="online-seats" aria-label="选择座位"></div>
        <fieldset id="onlineOptions" class="online-options"><legend>房间规则 · 房主设置</legend>
          <label>玩法<select id="onlineGameMode"><option value="match">完整升级对局</option><option value="practice">快速一局</option></select></label>
          <label>电脑难度<select id="onlineDifficulty"><option value="easy">简单</option><option value="normal">普通</option><option value="hard">困难</option></select></label>
          <label>每回合<select id="onlineTurnSeconds"><option value="15">15 秒</option><option value="30">30 秒</option><option value="60">60 秒</option><option value="90">90 秒</option></select></label>
          <label class="online-checkbox"><input type="checkbox" id="onlinePartnerView" checked />出完后可看对家手牌</label>
        </fieldset>
        <p id="onlineRoomHint" class="online-help"></p>
        <div class="online-actions"><button class="btn btn-primary" id="btnOnlineReady">我准备好了</button><button class="btn" id="btnOnlineStart">开始对局</button><button class="btn" id="btnOnlineTable">回牌桌</button><button class="btn btn-ghost" id="btnOnlineLeave">退出房间</button></div>
      </section>
      <p id="onlineStatus" role="status" aria-live="polite"></p>
      <p id="onlineAnnouncer" class="online-announcer" role="status" aria-live="polite"></p>
    </div>`;
    $('app').append(overlay);
    setupCodeGrid();
    const hud = document.createElement('button'); hud.id = 'onlineHud'; hud.type = 'button'; hud.className = 'btn online-hud hidden';
    document.querySelector('.toolbar-right').prepend(hud);
    $('btnOnlinePublic').onclick = () => open('public');
    document.querySelectorAll('[data-online-mode]').forEach(b => { b.onclick = () => open(b.dataset.onlineMode); });
    $('btnOnlineCreate').onclick = () => enter('room:create'); $('btnOnlineJoin').onclick = () => enter('room:join');
    $('btnOnlineResume').onclick = () => enter('session:resume'); $('onlineServer').oninput = updateResume;
    $('onlineRoomCode').addEventListener('keydown', event => { if (event.key === 'Enter') enter('room:join'); });
    $('btnOnlineReady').onclick = () => request('room:ready'); $('btnOnlineStart').onclick = () => request('room:start');
    $('btnOnlineInvite').onclick = copyInvite; $('btnOnlineInviteLink').onclick = copyInviteLink;
    $('onlineCodeCard').onclick = copyInvite; $('btnOnlineLeave').onclick = leave;
    $('btnCodeShuffle').onclick = () => {
      wordVariant++;
      if (current) $('onlineCodeWord').textContent = codeWord(current.room.code);
    };
    $('btnOnlineNameEdit').onclick = () => {
      $('onlineNameRow').classList.add('is-editing'); $('onlineNickname').focus();
    };
    $('btnOnlineBack').onclick = () => current?.game ? $('onlineOverlay').classList.add('hidden') : leave();
    $('btnOnlineTable').onclick = () => $('onlineOverlay').classList.add('hidden'); hud.onclick = () => open(mode);
    for (const name of ['onlineGameMode', 'onlineDifficulty', 'onlineTurnSeconds', 'onlinePartnerView']) $(name).onchange = () => request('room:options', {
      options: { gameMode: $('onlineGameMode').value, difficulty: $('onlineDifficulty').value,
        turnSeconds: Number($('onlineTurnSeconds').value), partnerView: $('onlinePartnerView').checked } });
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape' && current?.game) { event.preventDefault(); event.stopPropagation(); overlay.classList.add('hidden'); }
      if (event.key === 'Tab') {
        const focusable = [...overlay.querySelectorAll('button, input, select')].filter(el => !el.disabled && el.getClientRects().length);
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { last.focus(); event.preventDefault(); }
        else if (!event.shiftKey && document.activeElement === last) { first.focus(); event.preventDefault(); }
      }
    });
    const query = new URLSearchParams(location.search);
    const inviteMode = query.get('online'), inviteCode = query.get('room') || '';
    if (WECHAT && LABEL[inviteMode] && /^\d{6}$/.test(inviteCode)) showWechatCard(inviteCode, inviteMode);
    else if (LABEL[inviteMode]) open(inviteMode).then(() => {
      let origin;
      try { origin = new URL($('onlineServer').value).origin; } catch {}
      const previous = read(SESSIONS)[mode + ':' + origin];
      if (previous && previous.code === inviteCode) enter('session:resume');
    });
    else updateResume();
  }
  GD.online = { mount, open, leave, request, updateNextButtons,
    action: (kind, data) => request('game:' + kind, data),
    get busy() { return busy || connecting; }, get connected() { return connected; }, get inGame() { return !!current?.game; },
    get dialogOpen() { return !!$('onlineOverlay') && !$('onlineOverlay').classList.contains('hidden'); },
    get room() { return current?.room || null; }, get snapshot() { return current; } };
})();
