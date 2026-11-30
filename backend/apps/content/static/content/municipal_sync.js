document.addEventListener('DOMContentLoaded', () => {
  const controls = [...document.querySelectorAll('.municipal-sync')];
  const csrf = document.querySelector('[name=csrfmiddlewaretoken]')?.value;
  if (!controls.length || !csrf) return;

  const number = new Intl.NumberFormat();
  const pending = new Map();
  const launchErrors = new Map();
  let datasets = {};

  function update(control) {
    const key = control.dataset.dataset;
    const data = datasets[key];
    const start = pending.get(key);
    const button = control.querySelector('button');
    const bar = control.querySelector('progress');
    const count = control.querySelector('.municipal-sync-count');
    const status = control.querySelector('.municipal-sync-status');
    if (!data) return;

    if (start && (data.running || data.attempt_id !== start.attempt)) pending.delete(key);
    const starting = pending.has(key);
    const active = data.running || starting;
    const launchError = launchErrors.get(key);
    if (launchError && (data.running || data.attempt_id !== launchError.attempt)) launchErrors.delete(key);
    const text = launchErrors.get(key)?.message || (starting ? 'Starting sync…' :
      data.running ? 'Importing…' : data.attempt || data.status);
    button.disabled = active;
    bar.hidden = !active && data.total === null;
    if (data.total !== null && !starting) {
      bar.max = data.total || 1;
      bar.value = data.total ? data.copied : Number(!active);
    } else {
      bar.removeAttribute('value');
    }
    count.textContent = data.total === null || starting ? '' :
      `${number.format(data.copied)} / ${number.format(data.total)} rows`;
    if (status.textContent !== text) status.textContent = text;
    status.title = data.message;
    const row = control.closest('tr');
    row.querySelector('.field-import_status').textContent = starting ? 'Starting' : data.status;
    row.querySelector('.field-last_attempt').textContent = data.attempt || 'Never run';
    row.querySelector('.field-rows').textContent = number.format(data.published_rows);
    row.querySelector('.field-geo_rows').textContent = number.format(data.published_geo_rows);
  }

  async function poll() {
    try {
      const response = await fetch(controls[0].dataset.progress, { cache: 'no-store' });
      if (!response.ok) return;
      datasets = await response.json();
      for (const control of controls) {
        const start = pending.get(control.dataset.dataset);
        if (start && Date.now() - start.time > 20000) pending.delete(control.dataset.dataset);
        update(control);
      }
    } catch {
      // Keep the last visible progress during a temporary connection failure.
    } finally {
      window.setTimeout(poll, 2000);
    }
  }

  for (const control of controls) {
    const button = control.querySelector('button');
    const status = control.querySelector('.municipal-sync-status');
    button.addEventListener('click', async () => {
      const key = control.dataset.dataset;
      launchErrors.delete(key);
      button.disabled = true;
      status.textContent = 'Starting sync…';
      pending.set(key, { attempt: datasets[key]?.attempt_id ?? null, time: Date.now() });
      try {
        const response = await fetch(button.dataset.sync, { method: 'POST', headers: { 'X-CSRFToken': csrf } });
        const result = await response.json();
        if (!response.ok) {
          launchErrors.set(key, { attempt: datasets[key]?.attempt_id ?? null, message: result.message });
          throw new Error(result.message);
        }
      } catch (error) {
        pending.delete(key);
        button.disabled = false;
        status.textContent = launchErrors.get(key)?.message || 'Could not start sync. Try again.';
        status.title = error.message;
      }
    });
  }
  poll();
});
