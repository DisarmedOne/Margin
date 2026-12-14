import { h, iconEl, api } from '../ui.js';
import { t, tn } from '../i18n.js';
import { savedShortcuts } from './bank.js';
import { myCentralExams, daysTo } from '../central-exams.js';

const done = (p, ch) => !!p.progress?.[ch]?.done;
const nextChapter = (p) => p.outline.chapters.findIndex((_, ch) => !done(p, ch));

// The home screen: one clear next step for today, then how the day, the exam and the group stand.
export default function today(root, S, ctx) {
  const page = h('div.page');
  root.append(page);
  let alive = true;

  const p = S.profile;
  const goal = S.settings.dailyGoal || 60;
  const xp = p.daily?.[p.today] || 0;
  const hour = new Date().getHours();
  const hello = hour < 5 ? t('Late night') : hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening');
  const papers = S.papers.filter((x) => x.status === 'ready' && x.outline?.chapters?.length);
  const open = [...papers].filter((x) => nextChapter(x) >= 0).sort((a, b) => (b.touchedAt ?? 0) - (a.touchedAt ?? 0))[0];

  const bar = (value, max) => h('div.mini-bar', {}, h('i', { style: `width:${Math.min(100, Math.round((value / max) * 100))}%` }));
  const tile = (label, ...body) => h('section.tile', {}, h('p.label', {}, label), ...body);

  // The three things worth doing today, in order. An exam's own plan comes before a paper picked by recency.
  const steps = (exam) => {
    const list = [];
    if (p.due) list.push({ name: tn(p.due, 'Review {n} card|Review {n} cards'), note: t('Before they fade.'), go: () => ctx.go({ name: 'review' }) });
    const item = exam?.today.find((x) => !x.done);
    const examPaper = item && papers.find((x) => x.id === item.paperId);
    if (examPaper) list.push({ name: t('Study {title}', { title: examPaper.outline.chapters[item.ch].title }), note: t('For {exam}.', { exam: exam.name }), go: () => ctx.go({ name: 'level', id: item.paperId, ch: item.ch, exam: exam.id }) });
    else if (open) {
      const ch = nextChapter(open);
      list.push({ name: t('Chapter {n}: {title}', { n: ch + 1, title: open.outline.chapters[ch].title }), note: open.outline.title, go: () => ctx.go({ name: 'level', id: open.id, ch }) });
    }
    list.push({ name: t('Ten practice questions'), note: t('From the exam question bank.'), go: () => ctx.go({ name: 'bank' }) });
    return list;
  };

  // With no exam of their own planned, a learner in their exam year sees their next central exam.
  const nextCentral = () => {
    const x = myCentralExams()?.exams.find((e) => daysTo(e.date) >= 0);
    return x ? { x, days: daysTo(x.date) } : null;
  };
  const examTile = (exam) =>
    exam
      ? tile(
          t('Next exam'),
          h('p.big', {}, tn(Math.max(0, exam.days), '{n} day|{n} days'), h('small', {}, ` ${t('to {exam}', { exam: exam.name })}`)),
          bar(exam.finished, Math.max(1, exam.total)),
          h('p.small', {}, t('{done} of {total} chapters finished', { done: exam.finished, total: exam.total })),
        )
      : nextCentral()
        ? (({ x, days }) =>
            tile(
              t('Next exam'),
              h('p.big', {}, tn(days, '{n} day|{n} days'), h('small', {}, ` ${t('to {exam}', { exam: t('{subject} central exam', { subject: x.subject }) })}`)),
              h('div', {}, h('button.btn.sm.secondary', { onclick: () => ctx.go({ name: 'exams' }) }, t('All your exam dates'))),
            ))(nextCentral())
      : tile(t('Next exam'), h('p.small', {}, t('Add an exam date and Margin plans each day for you.')), h('div', {}, h('button.btn.sm.secondary', { onclick: () => ctx.go({ name: 'exams' }) }, t('Add an exam'))));

  const groupTile = (group) => {
    if (!group) return null;
    const members = [...group.members].sort((a, b) => b.weekXp - a.weekXp).slice(0, 4);
    return tile(
      group.name,
      h('p.small', {}, t('{done} of {goal} XP this week', { done: group.weekXp, goal: group.weeklyGoal })),
      bar(group.weekXp, group.weeklyGoal),
      h('ul.today-members', {}, members.map((m) => h('li', {}, h('span', {}, m.me ? t('You') : m.name), h('span.small', {}, m.today ? t('studied today') : `${m.weekXp} XP`)))),
    );
  };

  const slot = h('div.today-grid');
  let saved = [];
  const draw = (exam, group) => {
    const list = steps(exam);
    const [first, ...rest] = list;
    page.replaceChildren(
      h('header.pagehead', {}, h('div.stack', { style: '--gap: var(--s2)' }, h('p.label', {}, new Date().toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' })), h('h1.display', {}, `${hello}${S.account?.name ? `, ${S.account.name}` : ''}.`))),
      papers.length || p.due
        ? h(
            'section.continue',
            {},
            h('div.stack', {}, h('p.label', {}, t('Today’s session')), h('h2.h2', {}, first.name), h('p.body', {}, first.note), rest.length ? h('p.small', {}, t('Then: {steps}', { steps: rest.map((x) => x.name).join(' · ') })) : null),
            h('div.row', {}, h('button.btn.lg', { onclick: first.go }, t('Start'), iconEl('arrow'))),
          )
        : h(
            'section.continue',
            {},
            h('div.stack', {}, h('p.label', {}, t('Start here')), h('h2.h2', {}, t('Add your first paper.')), h('p.body', {}, t('Or warm up with questions from past exams. No paper needed.'))),
            h('div.row', {}, h('button.btn.lg', { onclick: () => ctx.go({ name: 'add' }) }, t('Add paper'), iconEl('arrow')), h('button.btn.secondary', { onclick: () => ctx.go({ name: 'bank' }) }, t('Practice questions'))),
          ),
      h(
        'div.today-grid',
        {},
        tile(t('Today'), h('p.big', {}, String(xp), h('small', {}, ` / ${goal} XP`)), bar(xp, goal), h('p.small', {}, xp >= goal ? t('Daily goal reached.') : t('{n} XP to today’s goal', { n: goal - xp }))),
        tile(
          t('Streak'),
          h('p.big', {}, String(p.streak), h('small', {}, ` ${tn(p.streak, 'day|days')}`)),
          h('p.small', {}, p.streak ? (xp > 0 ? t('Kept for today.') : t('Study today to keep it.')) : t('Finish a level to start one.')),
        ),
        examTile(exam),
        groupTile(group),
      ),
      rest.length
        ? h(
            'section.today-steps',
            {},
            h('p.label', {}, t('Your plan for today')),
            h('ul', {}, list.map((s, i) => h('li', {}, h('span.num', {}, String(i + 1)), h('span.stack', { style: '--gap: var(--s1)' }, h('b', {}, s.name), h('span.small', {}, s.note)), h('button.btn.sm.secondary', { onclick: s.go }, t('Start'))))),
          )
        : '',
      saved.length
        ? h(
            'section.today-steps',
            {},
            h('p.label', {}, t('Saved')),
            h('ul', {}, saved.map((s) => h('li', {}, iconEl('bookmark'), h('span.stack', { style: '--gap: var(--s1)' }, h('b', {}, s.title), h('span.small', {}, s.note)), h('button.btn.sm.secondary', { onclick: () => ctx.go(s.route) }, t('Start'))))),
          )
        : '',
    );
  };
  const getLocale = () => document.documentElement.lang || undefined;

  draw(null, null);
  // The exam, the group and the Search bookmarks arrive a moment later; the page is already usable.
  (async () => {
    const hasSaved = (() => { try { return JSON.parse(localStorage.getItem('margin.bank.saved'))?.length > 0; } catch { return false; } })();
    const [exams, groups, index] = await Promise.all([
      api(window.margin.listExams()).catch(() => []),
      S.account ? api(window.margin.listGroups()).catch(() => []) : [],
      hasSaved ? api(window.margin.bankIndex()).catch(() => null) : null,
    ]);
    const exam = exams.filter((x) => x.days >= 0)[0] ?? null;
    if (index) saved = savedShortcuts(index);
    if (alive && (exam || groups.length || saved.length)) draw(exam, groups[0] ?? null);
  })();
  return () => (alive = false);
}
