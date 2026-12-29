export function cleanText(text, maxLength) {
  // Prevent incoming macOS speech directives from changing voice/rate or pausing the queue.
  const clean = text.replaceAll('[[', '［［').replaceAll(']]', '］］')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const characters = Array.from(clean);
  return characters.length > maxLength ? `${characters.slice(0, maxLength).join('')}…` : clean;
}

export function replaceContent(text, defaults, overrides) {
  const readings = overrides ? {...defaults, ...overrides} : defaults;
  const terms = Object.keys(readings).sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  const pattern = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|');
  return text.replace(new RegExp(pattern, 'gu'), term => readings[term]);
}
