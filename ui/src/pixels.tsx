// Original character artwork (CC0) from https://github.com/litomore-live/assets/tree/main/characters/pixel-streamer
import streamer from './assets/streamer.webp';
import wordmark from './assets/wordmark.svg';

export function Masthead() {
  return <div className="masthead">
    <div className="brand">
      <span>LITOMORE LIVE</span>
      <img src={wordmark} alt="blivechat-say" />
    </div>
    <div className="waveform" aria-hidden="true">
      {[2, 4, 2, 6, 10, 4, 8, 3, 5, 12, 7, 4, 2, 5, 9, 3, 7, 4, 2].map((size, index) =>
        <i key={index} style={{height: size * 5}} />)}
    </div>
    <div className="artwork" aria-hidden="true">
      <img src={streamer} alt="" />
      <span className="radio" />
      <span className="speech" />
    </div>
  </div>;
}

const icons = {
  viewers: <>
    <path d="M1 2h2v1h2v1h6V3h2V2h2v5h1v6h-2v1H2v-1H0V7h1z"/>
    <path fill="#ff93d2" d="M2 4h1v1h2v1h6V5h2V4h1v4h1v4h-2v1H3v-1H1V8h1z"/>
    <path fill="white" d="M4 10h8v3H4z"/>
    <path d="M4 8h2v2H4zM10 8h2v2h-2zM7 10h2v1H7z"/>
  </>,
  voice: <>
    <path d="M5 1h6v1h2v2h2v4h1v6h-2v1h-4V7h3V5h-1V4h-2V3H6v1H4v1H3v2h3v8H2v-1H0V8h1V4h2V2h2z"/>
    <path fill="#b692ff" d="M1 9h2v4H1zM4 8h1v6H4zM11 8h1v6h-1zM13 9h2v4h-2z"/>
  </>,
  services: <>
    <path d="M1 7h2V5h2V3h6v2h2v2h2v1h1v4h-2v1H2v-1H0V8h1z"/>
    <path fill="#8ddfff" d="M2 8h2V6h2V4h4v2h2v2h2v1h1v2h-2v1H3v-1H1V9h1z"/>
    <path fill="white" d="M6 5h3v1H6zM5 6h1v1H5z"/>
    <path d="M4 9h2v1H4zM7 9h2v1H7zM10 9h2v1h-2z"/>
  </>,
  events: <>
    <path d="M7 1h2v2h2v1h2v5h1v1h1v3h-5v2H6v-2H1v-3h1V9h1V4h2V3h2z"/>
    <path fill="#ffdc65" d="M6 4h4v1h1v1h1v4h1v1H3v-1h1V6h1V5h1zM7 13h2v1H7z"/>
    <path fill="white" d="M5 6h1v3H5z"/>
  </>,
  history: <>
    <path d="M2 1h12v1h1v10h-1v1H7v1H5v1H3v-2H1V2h1z"/>
    <path fill="#8ddfff" d="M2 2h12v10H6v1H4v-1H2z"/>
    <path fill="white" d="M3 3h10v1H3z"/>
    <path d="M4 6h8v1H4zM4 9h6v1H4z"/>
  </>,
  rules: <>
    <path d="M4 1h5v1h6v2H9v2H4V4H1V2h3zM9 6h5v1h1v2h-1v1H9V9H1V7h8zM3 10h5v2h7v2H8v1H3v-1H1v-2h2z"/>
    <path fill="#72f2db" d="M5 2h3v3H5zM10 7h3v2h-3zM4 11h3v3H4z"/>
  </>,
};

export function PixelIcon({name}: {name: keyof typeof icons}) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 16 16" fill="var(--ink)" shapeRendering="crispEdges">{icons[name]}</svg>;
}

const avatars = [
  ['#ffd6ef', 'M2 2h2v1h2v1h4V3h2V2h2v5h1v5h-2v1H3v-1H1V7h1z'],
  ['#d9caff', 'M5 3h6v1h2v2h1v2h1v6h-2v-1h-2v1H9v-1H7v1H5v-1H3v1H1V8h1V6h1V4h2z'],
  ['#abf7e9', 'M3 2h2v2H3zM11 2h2v2h-2zM5 4h6v1h2v2h2v2h1v3h-2v-2h-1v3h-2v-2H5v2H3v-3H2v2H0V9h1V7h2V5h2zM1 13h2v1H1zM13 13h2v1h-2z'],
  ['#ffea97', 'M3 1h3v4h4V1h3v5h1v1h1v5h-2v1H3v-1H1V7h1V6h1z'],
];

export function Avatar({name}: {name: string}) {
  // Keep the same sprite when filtering or reordering the viewer list.
  let index = 0;
  for (const char of name) index = (index * 31 + char.codePointAt(0)!) % avatars.length;
  const [background, sprite] = avatars[index];
  return <span className="viewer-avatar" style={{background}} aria-hidden="true">
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
      <path fill="currentColor" d={sprite} />
      <path fill="white" d="M4 7h2v3H4zM10 7h2v3h-2z"/>
    </svg>
  </span>;
}
