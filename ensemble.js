(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const drums = window.EchoTouchDrums;
  const seats = Object.entries({snare: 4, tenor: 4, bass: 8, cymbal: 4}).flatMap(([kit, count]) =>
    Array.from({length: count}, (_, i) => ({
      id: kit + (i + 1), kit, label: drums.instrumentLabels[kit] + ' ' + (i + 1),
      pad: kit === 'bass' ? 'B' + (i + 1) : undefined,
    })));
  const bySeat = new Map(seats.map(seat => [seat.id, seat]));
  const connections = new Map();
  const limit = 4;
  let peer, upstream, host, own, audio, selected;
  let roster = new Map();
  let renderedSeat;

  function message(text) { $('room-status').textContent = text; }
  async function unlock() {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') await audio.resume();
  }

  function parseRoom(value) {
    let id = value.trim();
    try { id = new URL(id).searchParams.get('room') || ''; } catch {}
    return /^echo-band-[a-f0-9]{24}$/.test(id) ? id : '';
  }

  function allowed(seat, hit) {
    return drums.validHit(hit) && seat &&
      (seat.pad ? seat.pad === hit.drum : drums.instruments[seat.kit].includes(hit.drum));
  }

  function play(hit) {
    if (audio?.state === 'running') drums.play(audio, [audio.destination], hit);
  }

  function showRoster() {
    $('capacity').textContent = roster.size + ' / 4 人';
    selected = bySeat.get(roster.get(own));
    const occupied = new Set(roster.values());
    $('seat').replaceChildren(...seats.map(seat => {
      const option = new Option(seat.label, seat.id);
      option.disabled = occupied.has(seat.id) && selected?.id !== seat.id;
      return option;
    }));
    $('seat').value = selected?.id || '';
    $('seat').disabled = !selected;
    $('players').replaceChildren(...Array.from(roster, ([id, seat]) => {
      const item = document.createElement('li');
      item.textContent = bySeat.get(seat).label + (id === own ? '（自分）' : '');
      return item;
    }));
    if (renderedSeat === selected?.id) return;
    renderedSeat = selected?.id;
    if (!selected) { $('ensemble-pads').replaceChildren(); return; }
    const seat = selected;
    drums.mount($('ensemble-pads'), {fixedInstrument: seat.kit, fixedPad: seat.pad, needsGesture: () => audio?.state !== 'running', async onHit(hit) {
      if (audio?.state !== 'running') await unlock();
      if (selected !== seat || !allowed(seat, hit)) return;
      play(hit);
      if (host) broadcast({type: 'hit', drum: hit.drum, accent: hit.accent});
      else upstream?.send({type: 'hit', drum: hit.drum, accent: hit.accent});
    }});
  }

  function broadcast(data, except) {
    for (const [id, {connection}] of connections) {
      if (id !== except && connection.open) connection.send(data);
    }
  }

  function shareRoster() {
    showRoster();
    broadcast({type: 'roster', players: Array.from(roster)});
  }

  function choose(id, seat) {
    if (!roster.has(id) || !bySeat.has(seat)) return false;
    for (const [player, current] of roster) if (player !== id && current === seat) return false;
    roster.set(id, seat);
    shareRoster();
    return true;
  }

  function admit(connection) {
    const id = connection.peer;
    if (connections.size >= limit - 1 || connections.has(id)) {
      connection.once('open', () => {
        connection.send({type: 'full'});
        setTimeout(() => connection.close(), 700);
      });
      return;
    }
    const entry = {connection, window: 0, hits: 0, timer: undefined};
    connections.set(id, entry);
    function remove() {
      if (connections.get(id) !== entry) return;
      clearTimeout(entry.timer);
      connections.delete(id);
      roster.delete(id);
      shareRoster();
    }
    entry.timer = setTimeout(() => { remove(); connection.close(); }, 12000);
    connection.on('open', () => {
      if (connections.get(id) !== entry) return;
      clearTimeout(entry.timer);
      roster.set(id, seats.find(seat => !Array.from(roster.values()).includes(seat.id)).id);
      shareRoster();
    });
    connection.on('data', data => {
      if (connections.get(id) !== entry || !roster.has(id) || !data) return;
      if (data.type === 'seat') {
        if (!choose(id, data.seat)) {
          connection.send({type: 'seat-unavailable'});
          connection.send({type: 'roster', players: Array.from(roster)});
        }
      } else if (data.type === 'hit' && allowed(bySeat.get(roster.get(id)), data)) {
        const now = performance.now();
        if (now - entry.window >= 1000) { entry.window = now; entry.hits = 0; }
        if (entry.hits++ >= 64) return;
        const hit = {type: 'hit', drum: data.drum, accent: data.accent};
        play(hit);
        broadcast(hit, id);
      }
    });
    connection.on('close', remove);
    connection.on('error', () => { remove(); connection.close(); });
  }

  function reset(text) {
    const active = peer;
    peer = upstream = selected = renderedSeat = undefined;
    for (const entry of connections.values()) clearTimeout(entry.timer);
    connections.clear();
    roster.clear();
    active?.destroy();
    $('room').hidden = true;
    $('invite-box').hidden = true;
    $('join-form').hidden = false;
    $('ensemble-pads').replaceChildren();
    $('announcements').textContent = '';
    message(text);
  }

  function connect(asHost, id) {
    if (peer) return;
    if (!window.Peer) { message('通信ライブラリを読み込めませんでした。'); return; }
    unlock().catch(() => {});
    host = asHost;
    const current = peer = new Peer(asHost ? id : undefined, {debug: 0});
    $('join-form').hidden = true;
    $('room').hidden = false;
    showRoster();
    message('接続中…');
    current.on('error', error => {
      if (peer === current) reset('接続できませんでした。' + error.type);
    });
    current.on('connection', c => { if (peer === current && host) admit(c); else c.close(); });
    current.on('open', myId => {
      if (peer !== current) return;
      own = myId;
      if (host) {
        roster.set(own, seats[0].id);
        shareRoster();
        const invite = new URL(location.href);
        invite.searchParams.set('room', id);
        $('invite-link').value = invite.href;
        $('invite-box').hidden = false;
        const qr = $('invite-qr');
        qr.replaceChildren();
        qr.hidden = true;
        try {
          if (window.QRCode) {
            new window.QRCode(qr, {text: invite.href, width: 160, height: 160});
            qr.hidden = false;
          }
        } catch {}
        message('ルームを作成しました。招待URLを共有できます。');
        return;
      }
      const channel = upstream = current.connect(id, {reliable: true, serialization: 'json'});
      const expired = setTimeout(() => { if (peer === current && !roster.has(own)) reset('参加がタイムアウトしました。'); }, 15000);
      channel.on('close', () => { clearTimeout(expired); if (peer === current) reset('ホストとの接続が終了しました。'); });
      channel.on('error', () => { clearTimeout(expired); if (peer === current) reset('通信エラーで退出しました。'); });
      channel.on('data', data => {
        if (peer !== current || !data) return;
        if (data.type === 'full') { clearTimeout(expired); reset('ルームは満員です。'); }
        if (data.type === 'hit' && drums.validHit(data)) play(data);
        if (data.type === 'seat-unavailable') $('announcements').textContent = 'その担当枠には参加者がいます。';
        if (data.type === 'roster' && Array.isArray(data.players)) {
          const next = new Map(data.players.filter(row => Array.isArray(row) && typeof row[0] === 'string' && bySeat.has(row[1])));
          if (!next.has(own) || next.size > limit) return;
          clearTimeout(expired);
          roster = next;
          showRoster();
          message('アンサンブルに参加しました。');
        }
      });
    });
  }

  $('seat').onchange = () => {
    const requested = $('seat').value;
    $('announcements').textContent = '';
    if (host) {
      if (!choose(own, requested)) showRoster();
    } else upstream?.send({type: 'seat', seat: requested});
  };
  $('create-room').onclick = () => connect(true, 'echo-band-' +
    Array.from(crypto.getRandomValues(new Uint8Array(12)), v => v.toString(16).padStart(2, '0')).join(''));
  $('join-form').onsubmit = event => {
    event.preventDefault();
    const id = parseRoom($('room-id').value);
    if (id) connect(false, id);
    else message('4人アンサンブルの招待URLまたはルームIDを入力してください。');
  };
  $('leave-room').onclick = () => reset('退出しました。');
  $('copy-link').onclick = async () => {
    try { await navigator.clipboard.writeText($('invite-link').value); message('招待URLをコピーしました。'); }
    catch { $('invite-link').select(); message('招待URLを選択しました。'); }
  };
  window.addEventListener('pagehide', () => reset('退出しました。'));
  $('room-id').value = parseRoom(location.href);
})();
