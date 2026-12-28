// SYF's look for every Excel file: logo, organisation name, title on light blue and the project bar in dark red.
const fs = require('fs');
const path = require('path');

// The project these sheets belong to, as printed on SYF's forms
const PROJECT = 'EORE-CPP/UNMAS (توعية عن مخلفات الحرب)';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const monthName = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const shortDate = (d) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;
const letter = (i) => String.fromCharCode(65 + i);

// One merged block of cells with the same style
const box = (v, s, span) => [{ v, s }, ...Array(span - 1).fill({ s })];

let logo; // read once, then kept in memory
function readLogo() {
  if (logo === undefined) {
    try {
      logo = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'logo.png'));
    } catch {
      logo = null; // the file still works without the logo
    }
  }
  return logo;
}

// The first 7 rows of a sheet: logo with the organisation name, the title and the project bar
function sheetHeader(title, widths) {
  const cols = widths.length;
  const end = letter(cols - 1);
  // Put the 96px logo in the middle of the page (a column of width w is about 7w + 5 pixels)
  const px = widths.map((w) => w * 7 + 5);
  const centre = px.reduce((a, b) => a + b, 0) / 2 - 48;
  let col = 0;
  let start = 0;
  while (col < cols - 1 && start + px[col] < centre) start += px[col++];
  const png = readLogo();
  return {
    rows: [
      [{ v: 'Save Youth Future Society\nجمعية إنقاذ المستقبل الشبابي', s: 15 }], [], [], [], [],
      box(title, 10, cols),
      box(`مشروع ${PROJECT}`, 11, cols)
    ],
    merges: [`A1:${end}5`, `A6:${end}6`, `A7:${end}7`],
    heights: { 1: 22, 2: 22, 3: 22, 4: 22, 5: 22, 6: 28, 7: 24 },
    image: png && { png, col, row: 0, width: 96, height: 96, offsetX: Math.round(centre - start), offsetY: 4 }
  };
}

module.exports = { PROJECT, monthName, shortDate, box, sheetHeader };
