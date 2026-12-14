// Invite friends: each new person who signs up with your code gives you one more free paper, up to a
// set number (supabase/papers.sql decides who counts). A friend's code can be typed in here too.
import { h, api, toast } from './ui.js';
import { t } from './i18n.js';

// The web app keeps the code (shim.js) and uses it once the friend signs in.
const LINK = 'https://steelfable.com/app/?ref=';

const REFUSED = {
  code: 'That code does not exist. Check it and try again.',
  self: 'That is your own code.',
  used: 'You have already used an invite code.',
  old: 'Invite codes are for new accounts, in their first week.',
  device: 'This device was first used with another account, so an invite code cannot be used on it.',
};

// Copies the signed-in person's invite link. Gives the invite details, or null if they could not be loaded.
export async function copyInviteLink() {
  try {
    const r = await api(window.margin.invite());
    try {
      await navigator.clipboard.writeText(LINK + r.code);
      toast(t('Invite link copied. Send it to a friend.'));
    } catch {
      toast(t('Your invite link: {link}', { link: LINK + r.code }));
    }
    return r;
  } catch (e) {
    toast(e.message);
    return null;
  }
}

// The library's card beside the paper count: what inviting has earned, and the link in one click.
export function inviteCard() {
  const box = h('section.quota.bonus', { style: 'display: none' });
  api(window.margin.invite()).then(
    (r) => {
      const left = r.max - r.earned;
      box.replaceChildren(
        h('p.h3', {}, t('{n} of {max} bonus papers earned', { n: r.earned, max: r.max })),
        h('div.segments', { 'aria-hidden': 'true' }, Array.from({ length: r.max }, (_, i) => h(`i${i < r.earned ? '.done' : ''}`))),
        h('p.small', {}, left ? t('Each friend who signs up with your link gives you one more free paper.') : t('You earned every bonus paper. Thanks for sharing Margin.')),
        left ? h('div', {}, h('button.btn.sm', { type: 'button', onclick: copyInviteLink }, t('Copy invite link'))) : null,
      );
      box.style.display = '';
    },
    () => {},
  );
  return box;
}

export function inviteBlock() {
  const mine = h('div.stack', { style: '--gap: var(--s2)' }, h('p.small', {}, t('Loading…')));
  api(window.margin.invite()).then(
    (r) => {
      const link = LINK + r.code;
      const copy = h(
        'button.btn.sm.secondary',
        {
          type: 'button',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(link);
              toast(t('Link copied.'));
            } catch {
              toast(t('Select the link and copy it.'));
            }
          },
        },
        t('Copy link'),
      );
      mine.replaceChildren(
        h('p.small', {}, t('Your code: {code}', { code: r.code })),
        h('p.small', { style: 'user-select: all; word-break: break-all' }, link),
        h('div.row', {}, copy),
        h('p.small', {}, t('Extra papers earned: {n} of {max}', { n: r.earned, max: r.max })),
      );
    },
    (e) => mine.replaceChildren(h('p.small', {}, e.message)),
  );

  const input = h('input.input', { type: 'text', maxlength: 8, autocomplete: 'off', spellcheck: false, 'aria-label': t('Invite code from a friend'), placeholder: 'ABCD2345', style: 'max-width: 160px; text-transform: uppercase' });
  const note = h('p.small', { role: 'status' });
  const use = h('button.btn.sm.secondary', { type: 'submit' }, t('Use code'));
  const form = h(
    'form.row',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        const code = input.value.trim();
        if (!code) return input.focus();
        use.disabled = true;
        try {
          const r = await api(window.margin.redeemInvite(code));
          note.textContent = r.error ? t(REFUSED[r.error] ?? REFUSED.code) : t('Done. Your friend gets one extra free paper.');
          if (!r.error) input.value = '';
        } catch (err) {
          note.textContent = err.message;
        } finally {
          use.disabled = false;
        }
      },
    },
    input,
    use,
  );

  return h(
    'div.stack',
    { style: '--gap: var(--s4)' },
    mine,
    h('div.stack', { style: '--gap: var(--s2)' }, h('p.small', { style: 'color: var(--ink)' }, t('Got a code from a friend?')), form, note),
  );
}
