const icons = {
  music: <>
    <path d="M3 18V9h2V6h3V4h3V2h10v2h3v2h3v3h2v9h2v10h-3v2h-7V16h4V9h-3V7H10v2H7v7h4v14H4v-2H1V18Z"/>
    <path fill="#fff" d="M5 16V9h2V6h3V4h12v2h3v3h2v7h-2V9h-3V7H10v2H7v7ZM3 20h2v6H3zM27 20h2v6h-2z"/>
    <path fill="#ff7c1b" d="M6 18h3v10H6zM23 18h3v10h-3z"/>
    <path d="M13 13h7v3h-4v8h-4v-4h1Z"/>
  </>,
  comedy: <>
    <path d="M4 4h24v3h3v15h-3v3h-8v2h-3v2h-3v2H9v-6H4v-3H1V7h3Z"/>
    <path fill="#fff" d="M5 6h22v3h2v11h-3v3h-8v2h-3v2h-3v-4H6v-3H3V9h2Z"/>
    <path d="M8 10h5v3H8zM19 10h5v3h-5zM8 15h16v3h-2v2h-3v1h-6v-1h-3v-2H8Z"/>
    <path fill="#ff721b" d="M13 18h6v2h-6z"/>
  </>,
  sports: <>
    <path d="M7 2h18v3h7v9h-3v3h-5v2h-3v2h-3v4h6v6H8v-6h6v-4h-3v-2H8v-2H3v-3H0V5h7Zm0 6H3v5h4Zm18 0v5h4V8Z" fillRule="evenodd"/>
    <path fill="#ff9824" d="M9 4h14v12h-3v2h-8v-2H9zM10 27h12v2H10z"/>
    <path fill="white" d="M10 5h2v8h-2zM15 7h2v2h3v2h-2v3h-4v-3h-2V9h3z"/>
  </>,
  tech: <>
    <path d="M3 3h26v2h2v20H1V5h2zM12 25h8v3h5v2H7v-2h5z"/>
    <path fill="white" d="M3 6h26v17H3z"/>
    <path d="M5 7h22v13H5z"/>
    <path fill="#ff7622" d="M12 10h2v2h-2v1h-2v1h2v1h2v2h-2v-1h-2v-1H8v-3h2v-1h2zM18 10h2v1h2v1h2v3h-2v1h-2v1h-2v-2h2v-1h2v-1h-2v-1h-2z"/>
  </>,
  art: <>
    <path d="M12 2h11v2h4v3h3v10h-3v3h-7v3h2v6h-3v2H9v-2H5v-3H2V12h2V8h3V5h5Z"/>
    <path fill="white" d="M13 4h9v2h4v3h2v7h-3v2h-7v7h2v2h-3v2h-7v-2H6v-3H4V13h2V9h3V7h4Z"/>
    <path fill="#ff6612" d="M8 12h5v5H8zM14 7h5v5h-5zM21 10h4v4h-4z"/>
    <path d="M9 20h5v5H9z"/>
  </>,
  live: <>
    <path d="M0 8h3V5h26v3h3v6h-3v4h3v6h-3v3H3v-3H0v-6h3v-4H0Z"/>
    <path fill="white" d="M2 9h3V7h22v2h3v3h-3v8h3v3h-3v2H5v-2H2v-3h3v-8H2Z"/>
    <path fill="#ff7016" d="M14 9h4v4h5v4h-3v5h-3v-2h-2v2h-3v-5H9v-4h5Z"/>
  </>,
}
const colours = ['#ff7924', '#ffbc69', '#f26220', '#fc9340', '#ffae50', '#f87b27']
export function Poster({ category, id }: { category: string, id: number }) {
  const kind = /music|concert|rock|jazz|pop/i.test(category) ? 'music'
    : /comedy|stand.?up/i.test(category) ? 'comedy'
    : /sport|game|match/i.test(category) ? 'sports'
    : /tech|conf|code/i.test(category) ? 'tech'
    : /art|workshop/i.test(category) ? 'art' : 'live'
  return <div className="poster" style={{ backgroundColor: colours[(id - 1) % colours.length] }}>
    <span>{category}</span>
    <svg aria-hidden viewBox="0 0 120 40" shapeRendering="crispEdges">
      <path fill="#fff" opacity=".24" d="M0 35h10v-4h12v-4h6v-3h8v-4h9v5h8v-4h14v-4h9v6h8v-4h10v-5h12v5h8v7h6v14H0z"/>
      <path opacity=".14" d="M0 24h6v4h9v4h8v3h10v-4h13v3h10v-6h18v3h17v-4h7v-3h5v-3h7v5h6v3h4v11H0z"/>
      <path fill="white" d="M37 16h2v3h3v2h-3v3h-2v-3h-3v-2h3zM88 6h2v3h3v2h-3v3h-2v-3h-3V9h3zM99 29h2v2h-2zM47 7h2v2h-2zM22 29h2v2h-2zM109 11h2v2h-2z"/>
      <path d="M79 27h2v2h2v2h-2v2h-2v-2h-2v-2h2zM30 25h2v2h-2zM95 17h2v2h-2z"/>
      <g transform="translate(44 4)" fill="#121110">{icons[kind]}</g>
    </svg>
  </div>
}
