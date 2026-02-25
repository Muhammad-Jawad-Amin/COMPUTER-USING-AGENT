const API = '';

let currentSessionId = null;
let currentSessionStatus = null;
let currentEventSource = null;
let streamingBubble = null;

function el(id) { return document.getElementById(id); }

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escHtmlNl(str) {
  return escHtml(str).replace(/\n/g, '<br>');
}

function stripAnsi(str) {
  return String(str ?? '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

function statusBadge(status) {
  return `<span class="status-badge status-${status}">${status}</span>`;
}

function scrollChat() {
  const c = el('chat-messages');
  c.scrollTop = c.scrollHeight;
}

function appendMsg(cls, html) {
  const div = document.createElement('div');
  div.className = `msg ${cls}`;
  div.innerHTML = html;
  el('chat-messages').appendChild(div);
  scrollChat();
  return div;
}

function setRunning(running) {
  el('msg-input').disabled = running;
  el('btn-send').disabled = running;
  el('btn-stop').style.display = running ? 'inline-flex' : 'none';
}

function setChatSessionActive(active) {
  const title = el('chat-panel-title');
  const placeholder = el('chat-placeholder');
  const messages = el('chat-messages');
  if (active) {
    title.classList.remove('hidden');
    placeholder.style.display = 'none';
    messages.style.display = 'flex';
  } else {
    title.classList.add('hidden');
    placeholder.style.display = 'flex';
    messages.style.display = 'none';
  }
}

function showDialog({ title, message, buttons }) {
  return new Promise((resolve) => {
    el('modal-title').textContent = title;
    el('modal-message').textContent = message;

    const container = el('modal-buttons');
    container.innerHTML = '';

    buttons.forEach((btn) => {
      const b = document.createElement('button');
      b.className = `modal-btn ${btn.style || ''}`;
      b.textContent = btn.label;
      b.addEventListener('click', () => {
        el('modal-overlay').style.display = 'none';
        resolve(btn.value);
      });
      container.appendChild(b);
    });

    const closeBtn = el('modal-close');
    const onClose = () => {
      el('modal-overlay').style.display = 'none';
      closeBtn.removeEventListener('click', onClose);
      resolve('cancel');
    };
    closeBtn.addEventListener('click', onClose);

    el('modal-overlay').style.display = 'flex';
  });
}


function getVncUrl() {
  const host = window.location.hostname || 'localhost';
  return `http://${host}:6080/vnc.html?resize=scale&autoconnect=true`;
}

function showVncFrame() {
  const frame = el('vnc-frame');
  frame.src = '';
  frame.style.display = 'block';
  el('vnc-placeholder').style.display = 'none';
  setTimeout(() => { frame.src = getVncUrl(); }, 200);
}

function showVncPlaceholder() {
  el('vnc-frame').src = '';
  el('vnc-frame').style.display = 'none';
  const ph = el('vnc-placeholder');
  ph.innerHTML = '<div class="icon" aria-hidden="true">🖥</div><div>Select or create a session to view the desktop</div>';
  ph.style.display = 'flex';
}

async function loadSessions() {
  try {
    const res = await fetch(`${API}/api/v1/sessions`);
    if (!res.ok) return;
    const list = await res.json();
    const cont = el('session-list');
    cont.innerHTML = '';

    if (!list.length) {
      cont.innerHTML = '<div class="empty-state">No sessions yet.<br>Click "+ New Task" to get started.</div>';
      return;
    }

    list.forEach(s => {
      const div = document.createElement('div');
      div.className = 'session-item' + (s.id === currentSessionId ? ' active' : '');
      div.dataset.id = s.id;
      div.setAttribute('role', 'listitem');
      div.innerHTML = `
        <div class="s-row">
          <div class="s-title">${escHtml(s.title || 'Untitled session')}</div>
          <button class="s-delete" title="Delete session" aria-label="Delete session">×</button>
        </div>
        <div class="s-meta">${statusBadge(s.status)}&nbsp;&nbsp;${new Date(s.updated_at).toLocaleString()}</div>
      `;
      div.addEventListener('click', (e) => {
        if (!e.target.classList.contains('s-delete')) openSession(s.id);
      });
      div.querySelector('.s-delete').addEventListener('click', (e) => {
        e.stopPropagation();
        deleteSession(s.id);
      });
      cont.appendChild(div);
    });

    if (currentSessionId) {
      const cur = list.find(s => s.id === currentSessionId);
      if (cur) el('chat-title-text').textContent = cur.title || 'Untitled session';
    }
  } catch {
  }
}

async function deleteSession(sessionId) {
  if (!confirm('Delete this session? This cannot be undone.')) return;
  try {
    const res = await fetch(`${API}/api/v1/sessions/${sessionId}`, { method: 'DELETE' });
    if (!res.ok) throw new Error();
    if (currentSessionId === sessionId) {
      currentSessionId = null;
      currentSessionStatus = null;
      closeEventSource();
      el('chat-messages').innerHTML = '';
      el('chat-title-text').textContent = '';
      el('btn-stop').style.display = 'none';
      el('msg-input').disabled = true;
      el('btn-send').disabled = true;
      setChatSessionActive(false);
      showVncPlaceholder();
    }
    await loadSessions();
  } catch {
    appendMsg('msg-error', 'Failed to delete session.');
  }
}

async function openSession(sessionId) {
  if (currentSessionId === sessionId) {
    el('layout').classList.remove('sidebar-open');
    return;
  }

  if (currentSessionId) {
    const isRunning = currentSessionStatus === 'running';
    const choice = await showDialog({
      title: 'Switch Session',
      message: isRunning
        ? 'The current session has a running agent. Switching will stop it. What would you like to do with the VM state?'
        : 'Switching to another session. What would you like to do with the VM state?',
      buttons: [
        { label: 'Keep State', value: 'keep', style: '' },
        { label: 'Reset VM', value: 'reset', style: 'primary' },
      ],
    });
    if (choice === 'cancel') return;

    el('layout').classList.remove('sidebar-open');

    try {
      await fetch(`${API}/api/v1/sessions/${sessionId}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset_display: choice === 'reset' }),
      });
    } catch {
      appendMsg('msg-error', 'Failed to activate session.');
      return;
    }
  } else {
    el('layout').classList.remove('sidebar-open');

    try {
      await fetch(`${API}/api/v1/sessions/${sessionId}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset_display: false }),
      });
    } catch {
      appendMsg('msg-error', 'Failed to activate session.');
      return;
    }
  }

  currentSessionId = sessionId;
  document.querySelectorAll('.session-item').forEach(d =>
    d.classList.toggle('active', d.dataset.id === sessionId)
  );

  try {
    const res = await fetch(`${API}/api/v1/sessions/${sessionId}`);
    if (!res.ok) throw new Error();
    const session = await res.json();

    currentSessionStatus = session.status;
    streamingBubble = null;
    el('chat-messages').innerHTML = '';
    el('chat-title-text').textContent = session.title || 'Untitled session';
    setChatSessionActive(true);
    el('msg-input').disabled = false;
    el('btn-send').disabled = false;

    try {
      const msgsRes = await fetch(`${API}/api/v1/sessions/${sessionId}/messages`);
      if (msgsRes.ok) {
        const messages = await msgsRes.json();
        messages.forEach(m => renderMessage(m));
      }
    } catch { }

    closeEventSource();
    setRunning(session.status === 'running');
    if (session.status === 'running') connectSSE(sessionId);

    showVncFrame();
    await loadSessions();
  } catch {
    appendMsg('msg-error', 'Failed to load session.');
  }
}

function renderMessage(m) {
  switch (m.message_type) {
    case 'text':
      if (m.role === 'user') {
        appendMsg('msg-user', escHtmlNl(m.content?.text || ''));
      } else {
        appendMsg('msg-assistant', escHtmlNl(m.content?.text || ''));
      }
      break;
    case 'tool_use': {
      let html = `<div class="tool-name">⚙ ${escHtml(m.content?.name)}</div>`;
      if (m.content?.input && Object.keys(m.content.input).length) {
        html += `<div class="tool-output">${escHtml(JSON.stringify(m.content.input, null, 2))}</div>`;
      }
      appendMsg('msg-tool', html);
      break;
    }
    case 'tool_result': {
      let html = `<div class="tool-name">✔ Result</div>`;
      if (m.content?.output) html += `<div class="tool-output">${escHtmlNl(stripAnsi(m.content.output))}</div>`;
      if (m.content?.error) html += `<div class="tool-output" style="color:var(--error)">${escHtmlNl(stripAnsi(m.content.error))}</div>`;
      if (m.content?.screenshot) html += `<img src="data:image/png;base64,${m.content.screenshot}" alt="screenshot">`;
      appendMsg('msg-tool', html);
      break;
    }
  }
}

function connectSSE(sessionId) {
  closeEventSource();
  const es = new EventSource(`${API}/api/v1/agent/${sessionId}/stream`);
  currentEventSource = es;

  es.onmessage = (e) => {
    try { handleEvent(JSON.parse(e.data)); } catch { }
  };

  es.onerror = () => {
    es.close();
    currentEventSource = null;
    if (currentSessionStatus === 'running') {
      appendMsg('msg-status', 'Connection lost. The task may still be running.');
    }
    setRunning(false);
    loadSessions();
  };
}

function closeEventSource() {
  if (currentEventSource) {
    currentEventSource.close();
    currentEventSource = null;
  }
}

function handleEvent(event) {
  if (event.type !== 'text_chunk' && event.type !== 'heartbeat') {
    streamingBubble = null;
  }

  switch (event.type) {
    case 'connected':
      appendMsg('msg-status', '<span class="spinner"></span> Connected — waiting for agent…');
      break;

    case 'user_message':
      appendMsg('msg-user', escHtmlNl(event.text));
      break;

    case 'text_chunk': {
      if (!streamingBubble) {
        streamingBubble = appendMsg('msg-assistant', '');
      }
      const span = document.createElement('span');
      span.innerHTML = escHtmlNl(event.text);
      streamingBubble.appendChild(span);
      scrollChat();
      break;
    }

    case 'tool_use': {
      let html = `<div class="tool-name">⚙ ${escHtml(event.name)}</div>`;
      if (event.input && Object.keys(event.input).length) {
        html += `<div class="tool-output">${escHtml(JSON.stringify(event.input, null, 2))}</div>`;
      }
      appendMsg('msg-tool', html);
      break;
    }

    case 'tool_result': {
      let html = `<div class="tool-name">✔ Result</div>`;
      if (event.output) html += `<div class="tool-output">${escHtmlNl(stripAnsi(event.output))}</div>`;
      if (event.error) html += `<div class="tool-output" style="color:var(--error)">${escHtmlNl(stripAnsi(event.error))}</div>`;
      if (event.screenshot) html += `<img src="data:image/png;base64,${event.screenshot}" alt="screenshot">`;
      appendMsg('msg-tool', html);
      break;
    }

    case 'api_response':
      if (event.error) appendMsg('msg-error', `API error: ${escHtml(event.error)}`);
      break;

    case 'heartbeat':
      break;

    case 'completed':
      currentSessionStatus = 'active';
      appendMsg('msg-status', '✓ Task completed.');
      setRunning(false);
      closeEventSource();
      loadSessions();
      break;

    case 'error':
      currentSessionStatus = 'active';
      appendMsg('msg-error', `Error: ${escHtml(event.message || 'Unknown error')}`);
      setRunning(false);
      closeEventSource();
      loadSessions();
      break;

    case 'cancelled':
      currentSessionStatus = 'active';
      appendMsg('msg-status', 'Task cancelled.');
      setRunning(false);
      closeEventSource();
      loadSessions();
      break;
  }
}

async function sendMessage() {
  const input = el('msg-input');
  const text = input.value.trim();
  if (!text || !currentSessionId) return;

  input.value = '';
  input.style.height = '80px';
  setRunning(true);
  currentSessionStatus = 'running';

  try {
    const res = await fetch(`${API}/api/v1/agent/${currentSessionId}/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });
    if (!res.ok) throw new Error();
    connectSSE(currentSessionId);
  } catch {
    appendMsg('msg-error', 'Failed to submit task.');
    setRunning(false);
    currentSessionStatus = 'active';
  }
}

async function stopTask() {
  if (!currentSessionId) return;
  try {
    await fetch(`${API}/api/v1/agent/${currentSessionId}/stop`, { method: 'POST' });
  } catch { }
}


async function newSession() {
  if (currentSessionId) {
    const isRunning = currentSessionStatus === 'running';
    const choice = await showDialog({
      title: 'Create New Session',
      message: isRunning
        ? 'The current session has a running agent. Creating a new session will stop it. What would you like to do with the VM state?'
        : 'Creating a new session. What would you like to do with the VM state?',
      buttons: [
        { label: 'Keep State', value: 'keep', style: '' },
        { label: 'Reset VM', value: 'reset', style: 'primary' },
      ],
    });
    if (choice === 'cancel') return;

    try {
      const res = await fetch(`${API}/api/v1/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error();
      const session = await res.json();

      await fetch(`${API}/api/v1/sessions/${session.id}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset_display: choice === 'reset' }),
      });

      closeEventSource();
      currentSessionId = session.id;
      currentSessionStatus = 'active';
      streamingBubble = null;
      el('chat-messages').innerHTML = '';
      el('chat-title-text').textContent = session.title || 'Untitled session';
      setChatSessionActive(true);
      el('msg-input').disabled = false;
      el('btn-send').disabled = false;
      setRunning(false);
      showVncFrame();
      await loadSessions();
    } catch {
      appendMsg('msg-error', 'Failed to create session.');
    }
  } else {
    try {
      const res = await fetch(`${API}/api/v1/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error();
      const session = await res.json();

      await fetch(`${API}/api/v1/sessions/${session.id}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset_display: false }),
      });

      currentSessionId = session.id;
      currentSessionStatus = 'active';
      streamingBubble = null;
      el('chat-messages').innerHTML = '';
      el('chat-title-text').textContent = session.title || 'Untitled session';
      setChatSessionActive(true);
      el('msg-input').disabled = false;
      el('btn-send').disabled = false;
      setRunning(false);
      showVncFrame();
      await loadSessions();
    } catch {
      appendMsg('msg-error', 'Failed to create session.');
    }
  }
}

/* ─── Audio streaming from VM ─── */

let audioCtx = null;
let audioWs = null;
let audioEnabled = false;
const SAMPLE_RATE = 44100;
const CHANNELS = 2;

function startAudio() {
  if (audioWs) return;

  audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SAMPLE_RATE });

  const host = window.location.hostname || 'localhost';
  audioWs = new WebSocket(`ws://${host}:4680`);
  audioWs.binaryType = 'arraybuffer';

  let nextTime = 0;

  audioWs.onmessage = (e) => {
    const raw = new Int16Array(e.data);
    const frames = raw.length / CHANNELS;
    if (frames === 0) return;

    const buf = audioCtx.createBuffer(CHANNELS, frames, SAMPLE_RATE);
    for (let ch = 0; ch < CHANNELS; ch++) {
      const out = buf.getChannelData(ch);
      for (let i = 0; i < frames; i++) {
        out[i] = raw[i * CHANNELS + ch] / 32768;
      }
    }

    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    if (nextTime < now) nextTime = now;
    src.start(nextTime);
    nextTime += buf.duration;
  };

  audioWs.onerror = () => { stopAudio(); };
  audioWs.onclose = () => { audioWs = null; };
}

function stopAudio() {
  if (audioWs) {
    audioWs.close();
    audioWs = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => { });
    audioCtx = null;
  }
}

function toggleAudio() {
  audioEnabled = !audioEnabled;
  const btn = el('btn-audio');
  if (audioEnabled) {
    btn.textContent = '\u{1F50A}';
    btn.classList.add('active');
    startAudio();
  } else {
    btn.textContent = '\u{1F507}';
    btn.classList.remove('active');
    stopAudio();
  }
}

el('btn-sidebar-toggle').addEventListener('click', () => {
  el('layout').classList.toggle('sidebar-open');
});

el('btn-new').addEventListener('click', newSession);
el('btn-send').addEventListener('click', sendMessage);
el('btn-stop').addEventListener('click', stopTask);
el('btn-audio').addEventListener('click', toggleAudio);

el('msg-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

el('msg-input').addEventListener('input', (e) => {
  const ta = e.target;
  ta.style.height = '80px';
  ta.style.height = Math.min(ta.scrollHeight, 240) + 'px';
});

window.addEventListener('beforeunload', (e) => {
  if (currentSessionId && currentSessionStatus === 'running') {
    e.preventDefault();
    e.returnValue = '';
  }
});

setInterval(loadSessions, 30_000);
loadSessions();
