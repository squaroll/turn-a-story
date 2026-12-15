function channels(color) {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color || '');
  return match ? match.slice(1).map(value => parseInt(value, 16)) : null;
}
function brightness(color) {
  const rgb = channels(color);
  return rgb ? rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 : 255;
}
export const resultWhiteMix = .36;
export const wheelRimWidth = 2;
export function selectedSectorColor(color) {
  const rgb = channels(color) || channels('#acd6f8');
  return 'rgb(' + rgb.map(value => Math.round(value + (255 - value) * resultWhiteMix)).join(',') + ')';
}
const inkOn = color => brightness(color) >= 140 ? '#111' : '#fff';

export function drawWheelArtwork(source, options, shades, { outline = true, labelSize = 14 } = {}) {
  const ctx = source.getContext('2d');
  const mid = source.width / 2;
  const scale = source.width / 420;
  const rim = wheelRimWidth * scale;
  const radius = mid - 2 * scale;
  const edge = radius - rim;
  const spans = [];
  const labels = [];
  ctx.clearRect(0, 0, source.width, source.height);
  ctx.save();
  ctx.beginPath();
  ctx.arc(mid, mid, radius, 0, 2 * Math.PI);
  ctx.clip();
  ctx.fillStyle = '#faf8fc';
  ctx.fillRect(0, 0, source.width, source.height);
  let startAngle = -Math.PI / 2;
  for (const [i, option] of options.entries()) {
    const arc = option.weight * Math.PI * 2 / 10000;
    if (arc <= 0) continue;
    const shade = shades[i] || '#b5c9df';
    spans.push({ angle: startAngle, level: brightness(shade) });
    ctx.beginPath();
    ctx.moveTo(mid, mid);
    ctx.arc(mid, mid, radius, startAngle, startAngle + arc);
    ctx.closePath();
    ctx.fillStyle = shade;
    ctx.fill();
    // Narrow sectors push the label outward, where the chord is wider.
    const reach = arc >= .35 ? .63 : arc >= .13 ? .68 : .74;
    const chord = 2 * reach * mid * Math.sin(arc / 2);
    const size = Math.min(labelSize * scale, chord * (option.indexLabel ? .95 : .8));
    const width = Math.min(mid * .55, 2 * (edge - reach * mid));
    if (size >= 6 * scale && width > 12 * scale) {
      labels.push({ option, center: startAngle + arc / 2, size, reach, width, ink: inkOn(shade) });
    }
    startAngle += arc;
  }
  for (const { option, center, size, reach, width, ink } of labels) {
    ctx.save();
    ctx.translate(mid, mid);
    const invert = Math.cos(center) < 0;
    ctx.rotate(invert ? center + Math.PI : center);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + Math.round(size) + 'px system-ui, "Microsoft YaHei", sans-serif';
    const characters = Array.from(option.indexLabel || option.shortLabel || option.label);
    const text = characters.length > 10 ? characters.slice(0, 9).join('') + '…' : characters.join('');
    ctx.fillText(text, (invert ? -1 : 1) * reach * mid, 0, width);
    ctx.restore();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(mid, mid, radius - rim / 2, 0, 2 * Math.PI);
  ctx.lineWidth = rim;
  ctx.strokeStyle = '#242139';
  ctx.stroke();
  if (outline || spans.length > 1) {
    ctx.lineWidth = 1 * scale;
    for (const [index, span] of spans.entries()) {
      const neighbour = spans[(index - 1 + spans.length) % spans.length];
      ctx.beginPath();
      ctx.moveTo(mid, mid);
      ctx.lineTo(mid + edge * Math.cos(span.angle), mid + edge * Math.sin(span.angle));
      ctx.strokeStyle = Math.min(span.level, neighbour.level) < 140 ? '#ffffff66' : '#2320305c';
      ctx.stroke();
    }
  }
}
