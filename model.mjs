export const timeZone = 'America/New_York';

export function easternDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

export function dailyQuote(quotes, day = easternDate()) {
  if (!quotes.length) return null;
  const index = Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000);
  return quotes[((index % quotes.length) + quotes.length) % quotes.length];
}

export const newLibrary = () => ({ quotes: [], subscriptions: [], daily: null });

export function validateLibrary(value) {
  if (!value || !Array.isArray(value.quotes) || !Array.isArray(value.subscriptions)) {
    throw new Error('The repository contains an invalid quotes.json file.');
  }
  return value;
}
