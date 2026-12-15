// Divide whole sections between equal-width columns. Pairing by height keeps
// the section counts within one even when a single open table is very tall.
function getSectionLanes(heights) {
  const ranked = heights.map((height, index) => ({height, index}))
    .sort((a, b) => b.height - a.height || a.index - b.index);
  const totals = [0, 0];
  const lanes = [];
  for (let i = 0; i < ranked.length; i += 2) {
    const first = totals[0] <= totals[1] ? 0 : 1;
    for (const [position, entry] of ranked.slice(i, i + 2).entries()) {
      const lane = first ^ position;
      lanes[entry.index] = lane;
      totals[lane] += entry.height;
    }
  }
  return lanes;
}

function balanceSections(grid) {
  if (getComputedStyle(grid).getPropertyValue('--detail-columns').trim() !== '2') {
    grid.removeAttribute('data-balanced');
    return;
  }
  const sections = Array.from(grid.children).filter(section => section.getClientRects().length);
  if (sections.length < 2) {
    grid.removeAttribute('data-balanced');
    return;
  }
  const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
  const heights = sections.map(section => section.getBoundingClientRect().height);
  const lanes = getSectionLanes(heights);
  const offsets = [0, 0];
  sections.forEach((section, index) => {
    const column = lanes[index] ^ lanes[0];
    section.style.setProperty('--detail-column', String(column + 1));
    section.style.setProperty('--detail-offset', `${offsets[column]}px`);
    offsets[column] += heights[index] + gap;
  });
  grid.setAttribute('data-balanced', '');
}

// Keep the actual nodes in place. Focus, open disclosures and in-progress
// edits must survive both resizing and moving between drawer and full screen.
export function observeDetailLayout(panel) {
  const body = panel?.querySelector('#dpBody');
  if (!body || typeof ResizeObserver === 'undefined') return;
  let grid = null;
  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (grid && panel.classList.contains('open')) balanceSections(grid);
    });
  }
  const sizes = new ResizeObserver(schedule);
  const children = new MutationObserver(bindSections);
  function bindSections() {
    sizes.disconnect();
    children.disconnect();
    grid = body.querySelector(':scope > .resource-detail-sections');
    children.observe(body, {childList: true});
    if (!grid) return;
    children.observe(grid, {childList: true});
    sizes.observe(panel);
    for (const section of grid.children) sizes.observe(section);
    schedule();
  }
  new MutationObserver(schedule).observe(panel, {attributes: true, attributeFilter: ['class']});
  bindSections();
}
