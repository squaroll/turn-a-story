export function drawWheelArtwork(source, options, shades) {
  const ctx = source.getContext('2d');
  const mid = source.width / 2;
  const scale = source.width / 420;
  ctx.clearRect(0, 0, source.width, source.height);
  let startAngle = -Math.PI / 2;
  for (const [i, option] of options.entries()) {
    const arc = option.weight * Math.PI * 2 / 10000;
    if (arc <= 0) continue;
    ctx.beginPath();
    ctx.moveTo(mid, mid);
    ctx.arc(mid, mid, mid - 2 * scale, startAngle, startAngle + arc);
    ctx.closePath();
    ctx.fillStyle = shades[i];
    ctx.fill();
    if (arc >= 0.13) {
      ctx.save();
      ctx.translate(mid, mid);
      const center = startAngle + arc / 2;
      const invert = Math.cos(center) < 0;
      ctx.rotate(invert ? center + Math.PI : center);
      ctx.fillStyle = '#111';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + Math.round((arc > 0.35 ? 14 : 11) * scale) + 'px system-ui, "Microsoft YaHei", sans-serif';
      const characters = Array.from(option.shortLabel || option.label);
      const text = characters.length > 10 ? characters.slice(0, 9).join('') + '…' : characters.join('');
      ctx.fillText(text, (invert ? -1 : 1) * mid * 0.63, 0, mid * 0.55);
      ctx.restore();
    }
    startAngle += arc;
  }
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 2 * scale, 0, 2 * Math.PI);
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = '#e7e7e7';
  ctx.stroke();
}

