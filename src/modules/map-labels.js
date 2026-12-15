// SVG labels are measured in map units so zoom and standalone exports share the same geometry.
function addFittedText(group, className, x, y, value, width) {
  return group.append('text').attr('class', className).attr('x', x).attr('y', y)
    .attr('dominant-baseline', 'central').attr('data-label-full', value)
    .attr('data-label-width', width).attr('aria-label', value).text(value);
}

export function gateway(group, {x, y, radius, type, color, name, id, width}) {
  group.append('text').attr('class', 'gw-label').attr('x', x).attr('y', y)
    .attr('text-anchor', 'middle').attr('dominant-baseline', 'central').attr('fill', color).text(type);
  caption(group, {x, y:y + radius + 5, dy:'.7em', value:name || id, width,
    className:name ? 'gw-name' : 'gw-id'});
}

export function caption(group, {x, y, dy=0, value, width, className, fill='var(--overlay-bg)', stroke='var(--hover-bg)', radius=4}) {
  group.append('rect').attr('class', 'gw-label-bg').attr('rx', radius)
    .attr('fill', fill).attr('stroke', stroke).attr('stroke-width', 0.75);
  addFittedText(group, className, x, y, value, width)
    .attr('text-anchor', 'middle').attr('dy', dy).attr('data-label-plate', '');
}

// Hub-Spoke leaves this space under each disc so a live change in text size
// keeps the captions clear without moving the map or its connection endpoints.
export function gatewayCaptionDepth(svg, maxScale) {
  const sample = svg.append('g').attr('class','lz-gw-node').attr('visibility','hidden').attr('aria-hidden','true')
    .style('--txt-scale',maxScale);
  try {
    for (const name of ['Gateway', '']) {
      gateway(sample, {x:0,y:0,radius:0,type:'NAT',color:'currentColor',name,id:'nat-example',width:160});
    }
    layout(sample.node());
    const bottoms = sample.selectAll('.gw-label-bg').nodes().map(plate => {
      const box = plate.getBBox();
      return box.y + box.height;
    });
    return Math.ceil(Math.max(...bottoms));
  } finally {
    sample.remove();
  }
}

export function vpcHeader(group, box, name, metadata, inset) {
  const width = Math.max(0, box.w - inset - 10);
  addFittedText(group, 'vpc-label', box.x + inset, box.y + 16, name, width);
  addFittedText(group, 'vpc-cidr', box.x + inset, box.y + 39, metadata, width);
}

export function accountStripe(group, box, color, name) {
  const width = 12;
  const x = box.x + width / 2, y = box.y + box.h / 2;
  group.append('rect').attr('class', 'vpc-account-stripe').attr('x', box.x).attr('y', box.y)
    .attr('width', width).attr('height', box.h).attr('rx', 2).attr('fill', color).attr('opacity', .7);
  addFittedText(group, 'vpc-account-label', x, y, name, Math.max(0, box.h - 12))
    .attr('text-anchor', 'middle').attr('transform', 'rotate(-90,' + x + ',' + y + ')');
}

export function executiveHeader(group, x, y, width, name, region) {
  addFittedText(group, 'exec-vpc-label', x + 12, y + 16, name, width - 24);
  if (region) group.append('text').attr('class', 'exec-region-label').attr('x', x + width - 12)
    .attr('y', y + 16).attr('text-anchor', 'end').attr('dominant-baseline', 'central').text(region);
}

function fitLabel(label) {
  const full = label.dataset.labelFull;
  if (label.textContent !== full) label.textContent = full;
  let width = Number(label.dataset.labelWidth);
  if (label.classList.contains('exec-vpc-label')) {
    const region = label.parentNode.querySelector('.exec-region-label');
    if (region) width -= region.getComputedTextLength() + 10;
  }
  if (label.getComputedTextLength() <= width) return;
  const letters = Array.from(full);
  let low = 0, high = letters.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    label.textContent = letters.slice(0, mid).join('') + '…';
    if (label.getComputedTextLength() <= width) low = mid;
    else high = mid - 1;
  }
  label.textContent = letters.slice(0, low).join('') + '…';
}

export function layout(svg) {
  if (!svg) return;
  svg.querySelectorAll('text[data-label-full]').forEach(fitLabel);
  const measured = Array.from(svg.querySelectorAll('[data-label-plate]'), text => ({
    plate: text.previousElementSibling, box: text.getBBox()
  }));
  for (const {plate, box} of measured) {
    plate.setAttribute('x', box.x - 6);
    plate.setAttribute('y', box.y - 3);
    plate.setAttribute('width', box.width + 12);
    plate.setAttribute('height', box.height + 6);
  }
}

