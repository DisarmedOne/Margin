// The Dutch central exams (first round), from the official timetable on examenblad.nl. One entry per year;
// add next year's when the CvTE publishes it. Times are Dutch local time.
import { KEY, YEARS, NO_CE } from './school-step.js';

const TIMETABLES = [
  // CvTE-25.00950, https://www.examenblad.nl/2027/examenrooster
  {"year":2027,"flex":["2027-04-01","2027-07-23"],"exams":{"vmbo-bb":{"Frans":["2027-05-21","13:30","15:00"],"Spaans":["2027-05-31","13:30","15:00"],"Turks":["2027-05-31","13:30","15:00"],"Arabisch":["2027-05-31","13:30","15:00"]},"vmbo-kb":{"Frans":["2027-05-21","13:30","15:30"],"Spaans":["2027-05-31","13:30","15:30"],"Turks":["2027-05-31","13:30","15:30"],"Arabisch":["2027-05-31","13:30","15:30"]},"vmbo-gt":{"Nederlands":["2027-05-14","13:30","15:30"],"Economie":["2027-05-18","13:30","15:30"],"Beeldende vorming":["2027-05-19","09:00","11:00"],"Engels":["2027-05-19","13:30","15:30"],"Muziek":["2027-05-20","09:00","11:00"],"Wiskunde":["2027-05-20","13:30","15:30"],"Aardrijkskunde":["2027-05-21","09:00","11:00"],"Frans":["2027-05-21","13:30","15:30"],"Duits":["2027-05-24","09:00","11:00"],"Nask 2":["2027-05-24","13:30","15:30"],"Geschiedenis":["2027-05-25","13:30","15:30"],"Fries":["2027-05-26","09:00","11:00"],"Biologie":["2027-05-26","13:30","15:30"],"Drama":["2027-05-27","09:00","11:00"],"Dans":["2027-05-27","09:00","11:00"],"Nask 1":["2027-05-27","13:30","15:30"],"Maatschappijkunde":["2027-05-28","13:30","15:30"],"Turks":["2027-05-31","13:30","15:30"],"Spaans":["2027-05-31","13:30","15:30"],"Arabisch":["2027-05-31","13:30","15:30"]},"havo":{"Kunst":["2027-05-14","09:00","12:00"],"Wiskunde A":["2027-05-14","13:30","16:30"],"Wiskunde B":["2027-05-14","13:30","16:30"],"Nederlands":["2027-05-18","13:30","16:30"],"Geschiedenis":["2027-05-19","13:30","16:30"],"Maatschappijwetenschappen":["2027-05-20","09:00","12:00"],"Biologie":["2027-05-20","13:30","16:30"],"Filosofie":["2027-05-21","09:00","12:00"],"Frans":["2027-05-21","13:30","16:00"],"Duits":["2027-05-24","09:00","11:30"],"Aardrijkskunde":["2027-05-24","13:30","16:30"],"Engels":["2027-05-25","13:30","16:00"],"Scheikunde":["2027-05-26","13:30","16:30"],"Economie":["2027-05-27","13:30","16:30"],"Muziek":["2027-05-28","09:00","11:30"],"Natuurkunde":["2027-05-28","13:30","16:30"],"Bedrijfseconomie":["2027-05-31","13:30","16:30"],"Russisch":["2027-06-01","09:00","11:30"],"Fries":["2027-06-01","09:00","11:30"],"Spaans":["2027-06-01","13:30","16:00"],"Turks":["2027-06-01","13:30","16:00"],"Arabisch":["2027-06-01","13:30","16:00"]},"vwo":{"Geschiedenis":["2027-05-14","13:30","16:30"],"Engels":["2027-05-18","13:30","16:00"],"Latijn":["2027-05-19","09:00","12:00"],"Scheikunde":["2027-05-19","13:30","16:30"],"Economie":["2027-05-20","13:30","16:30"],"Muziek":["2027-05-21","09:00","11:30"],"Nederlands":["2027-05-21","13:30","16:30"],"Kunst":["2027-05-24","09:00","12:00"],"Natuurkunde":["2027-05-24","13:30","16:30"],"Duits":["2027-05-25","09:00","11:30"],"Bedrijfseconomie":["2027-05-25","13:30","16:30"],"Maatschappijwetenschappen":["2027-05-26","09:00","12:00"],"Biologie":["2027-05-26","13:30","16:30"],"Grieks":["2027-05-27","09:00","12:00"],"Aardrijkskunde":["2027-05-27","13:30","16:30"],"Wiskunde B":["2027-05-28","13:30","16:30"],"Wiskunde C":["2027-05-28","13:30","16:30"],"Wiskunde A":["2027-05-28","13:30","16:30"],"Filosofie":["2027-05-31","09:00","12:00"],"Frans":["2027-05-31","13:30","16:00"],"Russisch":["2027-06-01","09:00","11:30"],"Fries":["2027-06-01","09:00","11:30"],"Spaans":["2027-06-01","13:30","16:00"],"Turks":["2027-06-01","13:30","16:00"],"Arabisch":["2027-06-01","13:30","16:00"]}}},
];

// The school year ends in summer: from August on, this year's exams are next calendar year's.
const examYearNow = (now = new Date()) => now.getFullYear() + (now.getMonth() >= 7 ? 1 : 0);

// The learner's own central exams, from the Me page: their level, year and subjects. Null when they are not
// in one of the two exam years of a Dutch secondary school. "later" means the timetable is not out yet.
export function myCentralExams(now = new Date()) {
  let me;
  try {
    me = JSON.parse(localStorage.getItem(KEY));
  } catch {}
  if (!me || me.country !== 'NL' || me.stage !== 'secondary' || !YEARS[me.level] || !me.year) return null;
  const toGo = YEARS[me.level] - me.year; // 0 in the final year, 1 the year before
  if (toGo < 0 || toGo > 1) return null;
  const year = examYearNow(now) + toGo;
  const table = TIMETABLES.find((x) => x.year === year);
  if (!table) return { year, later: true, exams: [], flex: [] };
  const fixed = table.exams[me.level] ?? {};
  const vmbo = me.level.startsWith('vmbo');
  const names = (me.subjects ?? []).map((s) => s.name).filter((n) => !NO_CE.has(n));
  const exams = names
    .filter((n) => fixed[n])
    .map((n) => ({ subject: n, date: fixed[n][0], start: fixed[n][1], end: fixed[n][2] }))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  // VMBO basis and kader (and every profielvak) sit their exam on a day the school picks within a window.
  const flex = vmbo ? names.filter((n) => !fixed[n] && (n === 'Profielvak' || me.level !== 'vmbo-gt')) : [];
  return { year, later: false, level: me.level, exams, flex, window: table.flex };
}

// Whole days from today to a "YYYY-MM-DD" date, by the calendar, not by hours.
export function daysTo(key, now = new Date()) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round((new Date(y, m - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
}
