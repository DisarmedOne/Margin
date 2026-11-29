// Asked once, the first time someone signs in: their first name, used to greet them here and in emails.
import { h } from './ui.js';
import { t } from './i18n.js';

// save(name) stores it; save(null) records that they skipped, so no app asks again.
// Escape only puts the question off until next time.
export function askName(save) {
  const input = h('input.input', { id: 'first-name', maxlength: '40', autocomplete: 'given-name' });
  const error = h('p.error-text', { role: 'alert' });
  const done = h('button.btn', { type: 'submit' }, t('Continue'));
  const skip = h('button.link.quiet', { type: 'button', onclick: () => send(null) }, t('Skip'));

  async function send(name) {
    done.disabled = skip.disabled = true;
    error.textContent = '';
    try {
      await save(name);
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
      done.disabled = skip.disabled = false;
    }
  }

  const dialog = h(
    'dialog.namestep',
    { 'aria-labelledby': 'name-title', onkeydown: (e) => e.stopPropagation(), onclose: () => dialog.remove() },
    h(
      'form',
      {
        onsubmit: (e) => {
          e.preventDefault();
          if (input.value.trim()) send(input.value);
          else error.textContent = t('Type your first name, or choose Skip.');
        },
      },
      h('h2.h2', { id: 'name-title' }, t('What is your first name?')),
      h('p.small', {}, t('We use it to greet you in the apps and in emails from Steelfable.')),
      h('label.label', { for: 'first-name' }, t('First name')),
      input,
      error,
      h('div.row', {}, done, skip),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  return dialog;
}
