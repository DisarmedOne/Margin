import { h, api, toast } from './ui.js';
import { t } from './i18n.js';

// "Report a mistake" next to anything that states a fact. The learner may say what is wrong; the report
// reaches the admin dashboard. `send(note)` does the sending.
const sent = new Set();
export function reportBtn(send, id) {
  const box = h('div.report');
  if (id && sent.has(id)) {
    box.append(h('span.small', {}, t('Reported')));
    return box;
  }
  const open = h('button.link.quiet', { type: 'button' }, t('Report a mistake'));
  open.onclick = () => {
    const note = h('input.input', { type: 'text', maxlength: '150', placeholder: t('What is wrong? (optional)'), 'aria-label': t('What is wrong? (optional)') });
    const go = h('button.btn.secondary.sm', { type: 'submit' }, t('Send report'));
    const form = h('form.report-form', {}, note, go);
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      try {
        await api(send(note.value.trim()));
        if (id) sent.add(id);
        box.replaceChildren(h('span.small', {}, t('Reported')));
        toast(t('Thanks. We will check this question.'));
      } catch (err) {
        go.disabled = false;
        toast(err.message);
      }
    };
    box.replaceChildren(form);
    note.focus();
  };
  box.append(open);
  return box;
}
