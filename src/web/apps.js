// The product switcher shown at the bottom of each web app's sidebar: the three apps, one sign-in.
const APPS = [
  ['Margin', '/app/'],
  ['Indent', '/app/indent/'],
  ['Fluent', '/app/fluent/'],
];

export function appSwitcher(current) {
  const nav = document.createElement('nav');
  nav.className = 'apps';
  nav.setAttribute('aria-label', 'Steelfable apps');
  const label = document.createElement('p');
  label.className = 'label';
  label.textContent = 'Steelfable apps';
  nav.append(label);
  for (const [name, href] of APPS) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = name;
    if (name === current) a.setAttribute('aria-current', 'page');
    nav.append(a);
  }
  return nav;
}
