// Rough "where is it" for a spot: the municipality and the town (町名) from a
// Japanese address, without block or house numbers. Official map PDFs label
// streets and towns the same way, so the town is what helps find a spot on one.

const PREFECTURE = /^(東京都|北海道|(?:京都|大阪)府|[^都道府県\s]{2,3}県)/;
// Lazy, so the earliest terminator wins: 新宿区市谷 → 新宿区, not 新宿区市.
const MUNICIPALITY = /^(.+?(?:市|区|郡.+?[町村]|町|村))/;
const NUMBERS_ON = /[0-9０-９一二三四五六七八九十〇]+丁目.*$|[0-9０-９].*$|[-－−].*$/;
const VAGUE_SUFFIX = /(付近|周辺|辺り|あたり)$/;

export interface SpotArea {
  /** Municipality, e.g. 高山市 / 千代田区 / 安八郡神戸町. Empty when unknown. */
  city: string;
  /** Town within it, e.g. 本町 / 奥飛騨温泉郷平湯. Empty when the address stops at the city. */
  area: string;
}

export function spotArea(address: string): SpotArea {
  let rest = address.trim().replace(PREFECTURE, '');
  const cityMatch = rest.match(MUNICIPALITY);
  if (!cityMatch) return { city: '', area: cleanArea(rest) };
  let city = cityMatch[1];
  rest = rest.slice(city.length);
  // City names that end in 市 before 市 itself: 四日市市, 廿日市市.
  if (city.endsWith('市') && rest.startsWith('市')) {
    city += '市';
    rest = rest.slice(1);
  }
  return { city: city.replace(VAGUE_SUFFIX, ''), area: cleanArea(rest) };
}

function cleanArea(rest: string): string {
  return rest.replace(NUMBERS_ON, '').replace(VAGUE_SUFFIX, '').trim();
}
