import L from 'leaflet';

// Fictional streets in the same local grid as shared/sample.ts. No third-party tiles.
export function drawDistrict(map: L.Map) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-600 -500 2360 1730');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const northWest = L.latLng(34.835, 113.526);
  const scale = 20_000 * 360;
  const origin = map.project(northWest, 0);
  function grid(x: number, y: number) {
    return map.unproject(origin.add(L.point(x, y).multiplyBy(256 / scale)), 0);
  }
  const bounds = L.latLngBounds(grid(-600, -500), grid(1760, 1230));
  const major = [
    'M-600 82H104Q152 82 152 130V1230', 'M280 -500V1230', 'M560 -500V1230',
    'M900 -500V1230', 'M1120 -500V89Q1120 120 1090 150L1020 220V1230',
    'M-600 536H306Q384 536 428 500L460 439H1110Q1180 439 1250 520L1760 530',
    'M-600 366H1020Q1180 366 1230 290L1760 290', 'M-600 219H1760',
    'M-600 635H1760', 'M-600 19H1760',
  ].join(' ');
  const minor = [
    'M-600 268H414V219M360 219V536M460 366V-500M400 366V439M500 366V293H900',
    'M640 536V-500M660 366V635M780 100V366M800 366V635M660 488H1020M940 122V219',
    'M560 122H1760M780 536H1760M70 122H460M-600 439H460M80 82V1230M450 536V1230',
    'M560 536H660M1020 300H1090V536M200 366V536M300 40H560',
    'M-600 700H1760M-600 -80H1760M-60 -500V1230M1200 -500V1230',
  ].join(' ');
  // Only static drawing instructions enter this SVG. Names and POIs from the API use textContent.
  svg.innerHTML = `
    <defs>
      <pattern id="urban-block" width="112" height="94" patternUnits="userSpaceOnUse">
        <path fill="var(--blocks)" d="M3 3h44v18H3zM4 26h22v34H4zM32 27h14v33H32zM56 4h30v25H56zM91 4h16v55H91zM55 35h30v25H55zM4 72h39v15H4zM55 71h52v16H55z"/>
        <path stroke="var(--alley)" stroke-width="3" d="M51 0v94M0 66h112"/>
      </pattern>
      <pattern id="grove" width="16" height="16" patternUnits="userSpaceOnUse">
        <circle fill="var(--alley)" cx="5" cy="6" r="2.8"/><circle fill="var(--alley)" cx="14" cy="14" r="2"/>
      </pattern>
    </defs>
    <rect x="-600" y="-500" width="2360" height="1730" fill="var(--land)"/>
    <rect x="-600" y="-500" width="2360" height="1730" fill="url(#urban-block)"/>
    <g fill="var(--land)" stroke="var(--alley)" stroke-width="3">
      <rect x="370" y="135" width="78" height="72" rx="6"/>
      <rect x="470" y="89" width="160" height="194" rx="8"/>
      <rect x="286" y="375" width="64" height="55" rx="7"/>
      <rect x="170" y="230" width="100" height="127" rx="6"/>
      <rect x="674" y="497" width="115" height="78" rx="8"/>
    </g>
    <path fill="url(#grove)" d="M470 89h160v194H470zM170 230h100v127H170zM674 497h114v76H674z"/>
    <path fill="var(--water)" d="M-600 950Q-50 720 160 674T512 590Q583 560 670 600T928 554Q1082 508 1170 307T1760 154V69Q1220 49 1106 302T920 508Q760 582 672 554T484 550Q242 641 126 639T-600 880Z"/>
    <path fill="var(--water)" d="M728 35Q810 -58 905 42C926 56 952 135 910 163Q855 213 772 159T728 35"/>
    <g fill="none" stroke-linejoin="round">
      <path d="${minor}" stroke="var(--street)" stroke-width="7"/>
      <path d="${major}" stroke="var(--land)" stroke-width="20"/>
      <path d="${major}" stroke="var(--avenue)" stroke-width="14"/>
      <path d="${major}" stroke="var(--land)" stroke-width="1.5"/>
      <path d="M-300 -110L98 307Q183 390 156 533T400 1010M-200 124L50 -120" stroke="var(--avenue)" stroke-width="7"/>
    </g>
    <g fill="var(--district-label)" letter-spacing="3" text-anchor="middle" font-size="19">
      <text x="407" y="185">西苑</text><text x="550" y="168">中央公园</text>
      <text x="221" y="313">体育场</text><text x="828" y="62">明湖</text>
      <text x="438" y="604">科创园</text><text x="1007" y="404">东苑</text>
      <text x="716" y="533">河畔广场</text>
    </g>
    <g fill="var(--street-label)" letter-spacing="5" text-anchor="middle" font-size="16">
      <text x="427" y="371">文 华 路</text><text x="701" y="224">湖 畔 路</text>
      <text transform="translate(284 330) rotate(-90)">科 创 街</text>
      <text transform="translate(904 310) rotate(-90)">松 林 街</text>
      <text x="604" y="640">滨 河 路</text>
    </g>`;
  L.svgOverlay(svg, bounds, { pane: 'tilePane', className: 'district' }).addTo(map);
  map.setMaxBounds(bounds);
}
