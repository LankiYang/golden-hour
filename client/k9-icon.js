export const DOG = 'M6.2 .7L10.1 6.3H13.9L17.8 .7L20.7 9.1L19.2 13.3L15.3 16.7L14.7 21.5L12 23.3L9.3 21.5L8.7 16.7L4.8 13.3L3.3 9.1Z';
export const DOG_MASK = DOG + 'M6.6 3.9L8.7 7L5.3 8.6Z M17.4 3.9L15.3 7L18.7 8.6Z M5.6 9.8H18.4L17.5 12.7L13.2 13.7L12 13.1L10.8 13.7L6.5 12.7Z M10.9 18.5H13.1L12.7 20.7H11.3Z';
export const VISOR = 'M7.3 10.7H16.7L16.3 11.9H7.7Z';

// One silhouette for the in-game marker and the end-of-round report.
export function k9Icon(doc) {
  const node = tag => doc.createElementNS('http://www.w3.org/2000/svg', tag);
  const svg = node('svg'), mask = node('path'), visor = node('path');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  mask.setAttribute('d', DOG_MASK);
  mask.setAttribute('fill-rule', 'evenodd');
  visor.setAttribute('d', VISOR);
  visor.setAttribute('style', 'fill:var(--k9v,currentColor)');
  svg.append(mask, visor);
  return svg;
}
