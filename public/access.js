const form = document.querySelector('#pinForm');
const input = document.querySelector('#pinCode');
const dots = document.querySelector('#pinDots');
const status = document.querySelector('#pinStatus');
const erase = document.querySelector('#pinErase');
const submit = document.querySelector('#pinSubmit');
const keys = [...document.querySelectorAll('[data-digit]')];
let length = 0;
let busy = false;

function render() {
  input.value = input.value.replace(/\D/g, '').slice(0, length);
  [...dots.children].forEach((dot, i) => dot.classList.toggle('is-filled', i < input.value.length));
  input.disabled = !length || busy;
  keys.forEach((key) => { key.disabled = !length || busy; });
  erase.disabled = busy || !input.value;
  submit.disabled = busy || !length || input.value.length !== length;
}

function edit(value) {
  input.value = value;
  status.textContent = '';
  render();
}

keys.forEach((key) => key.addEventListener('click', () => edit(input.value + key.dataset.digit)));
erase.addEventListener('click', () => edit(input.value.slice(0, -1)));
input.addEventListener('input', () => edit(input.value));
document.addEventListener('keydown', (event) => {
  if (!length || busy || event.ctrlKey || event.metaKey || event.altKey || event.target === input) return;
  if (/^\d$/.test(event.key)) {
    event.preventDefault();
    edit(input.value + event.key);
  } else if (event.key === 'Backspace') {
    event.preventDefault();
    edit(input.value.slice(0, -1));
  } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  busy = true;
  status.textContent = 'Vérification du code…';
  render();
  try {
    const response = await fetch('/api/access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: input.value }),
    });
    if (response.ok) {
      window.location.replace('/');
      return;
    }
    const data = await response.json();
    if (data.blocked) length = 0;
    status.textContent = data.error || 'Impossible de vérifier le code PIN.';
  } catch {
    status.textContent = 'Connexion indisponible. Réessaie.';
  }
  input.value = '';
  busy = false;
  render();
  input.focus({ preventScroll: true });
});

async function initialise() {
  try {
    const response = await fetch('/api/access');
    const { digits, authenticated, blocked, error } = await response.json();
    if (blocked) {
      status.textContent = error;
      return;
    }
    if (!response.ok) throw new Error();
    if (authenticated) {
      window.location.replace('/');
      return;
    }
    length = digits;
    input.maxLength = digits;
    dots.replaceChildren(...Array.from({ length }, () => {
      const dot = document.createElement('span');
      dot.className = 'pin-dot';
      return dot;
    }));
    render();
  } catch {
    status.textContent = 'Connexion indisponible. Actualise la page pour réessayer.';
  }
}

initialise();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
