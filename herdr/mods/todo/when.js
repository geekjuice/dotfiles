// Reads when a todo is due from its own words: "merge this tomorrow", "call the vet at 3pm",
// "ping Tobias in 2h", "renew the cert dec 20". The words stay as typed.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Whole words only: "monitor" is not Monday, and "decide 2" is not December 2.
const DAY = /\b(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/;
const DATE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{1,2})\b/;
const SPAN = /\bin (\d+|an?) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?)\b/;
// The hour a day means when its todo names none.
const MORNING = 9;
const HOUR = 3600e3;

// The hour and minute the words name, or null. "at 3" counts only beside a day: "look at 3 PRs"
// names no time. With no am or pm, 1 to 7 is the afternoon.
function clock(words, dayNamed) {
  if (/\bnoon\b/.test(words)) return [12, 0];
  const found = /\b(\d{1,2})(?::([0-5]\d))? ?([ap])m\b/.exec(words) ?? /\b(\d{1,2}):([0-5]\d)\b/.exec(words)
    ?? (dayNamed ? /\bat (\d{1,2})\b/.exec(words) : null);
  if (!found) return null;
  const hour = Number(found[1]);
  const minute = Number(found[2] ?? 0);
  if (found[3]) return hour >= 1 && hour <= 12 ? [(hour % 12) + (found[3] === "p" ? 12 : 0), minute] : null;
  if (hour > 23) return null;
  return [hour >= 1 && hour < 8 ? hour + 12 : hour, minute];
}

// When the words say a todo is due, in ms, or null when they name no time. `from`: when they
// were written. A day with no hour means 9:00, and "today" once 9:00 has gone means two hours on.
export function when(text, from) {
  const words = String(text).toLowerCase();
  const span = SPAN.exec(words);
  const count = span ? Number(span[1]) || 1 : 0;
  if (span && /^[mh]/.test(span[2])) return from + count * (span[2][0] === "m" ? 60e3 : HOUR);
  const date = DATE.exec(words);
  const weekday = DAY.exec(words);
  const tomorrow = /\b(tomorrow|tmrw|tmr)\b/.test(words);
  const today = /\btoday\b/.test(words);
  const time = clock(words, Boolean(span || date || weekday || tomorrow || today));
  const [hour, minute] = time ?? [MORNING, 0];
  const start = new Date(from);
  // That hour, `ahead` days after the day the words were written.
  const on = (ahead) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + ahead, hour, minute).getTime();
  if (span) return on(count * (span[2][0] === "w" ? 7 : 1));
  if (tomorrow) return on(1);
  if (today) return time || on(0) > from ? on(0) : from + 2 * HOUR;
  if (date) {
    const day = (year) => new Date(year, MONTHS.indexOf(date[1].slice(0, 3)), Number(date[2]), hour, minute).getTime();
    return day(start.getFullYear()) > from ? day(start.getFullYear()) : day(start.getFullYear() + 1);
  }
  if (!weekday && !time) return null;
  // A weekday, or an hour alone: the next time it comes.
  for (let ahead = 0; ahead < 8; ahead += 1) {
    if (on(ahead) > from && (!weekday || new Date(on(ahead)).getDay() === DAYS.indexOf(weekday[1].slice(0, 3)))) return on(ahead);
  }
  return null;
}

// How a row says it: "today 3 PM", "tomorrow 9 AM", "Fri 9:30 AM", "Dec 20 9 AM".
export function short(ms, now) {
  const at = new Date(ms);
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(new Date(now))) / 864e5);
  const hour = `${at.getHours() % 12 || 12}${at.getMinutes() ? `:${String(at.getMinutes()).padStart(2, "0")}` : ""} ${at.getHours() < 12 ? "AM" : "PM"}`;
  const name = (names, index) => names[index][0].toUpperCase() + names[index].slice(1);
  if (days === 0) return `today ${hour}`;
  if (days === 1) return `tomorrow ${hour}`;
  if (days === -1) return `yesterday ${hour}`;
  if (days > 1 && days < 7) return `${name(DAYS, at.getDay())} ${hour}`;
  return `${name(MONTHS, at.getMonth())} ${at.getDate()} ${hour}`;
}
