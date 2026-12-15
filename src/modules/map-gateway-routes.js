import { getRouteGatewayId } from './map-topology.js';
import { esc, gcv } from './utils.js';

export function buildIndex(topology) {
  const index = new Map();
  for (const [subnetId, gatewayId] of topology.routes) {
    const routes = topology.subRT[subnetId]?.Routes || [];
    const ranges = routes.filter(route => getRouteGatewayId(route) === gatewayId)
      .map(route => route.DestinationCidrBlock || route.DestinationIpv6CidrBlock || route.DestinationPrefixListId)
      .filter(value => typeof value === 'string' && value.length);
    if (!ranges.length) continue;
    if (!index.has(gatewayId)) index.set(gatewayId, new Map());
    index.get(gatewayId).set(subnetId, [...new Set(ranges)]);
  }
  return index;
}

export function destinations(bySubnet, subnetId) {
  if (!bySubnet) return [];
  if (subnetId !== undefined) return bySubnet.get(subnetId) || [];
  return [...new Set([...bySubnet.values()].flat())].sort();
}

export function caption(ranges, type) {
  if (!ranges.length) return '';
  const label = ranges.length === 1 ? ranges[0] : ranges.length + ' destinations';
  return label + ' → ' + type;
}

export function tooltip(ranges) {
  const body = ranges.length ? ranges.map(value => '<div class="tt-r">' + esc(value) + '</div>').join('') :
    '<div class="tt-r">No active subnet route found in the imported data.</div>';
  return '<div class="tt-sec"><div class="tt-sh">Subnet routes</div>' + body + '</div>';
}

function drawCaption(layer, gatewayId, text, x, y, left, color) {
  const label = layer.append('g').attr('class', 'route-label-g visible').attr('data-gid', gatewayId);
  const title = label.append('text').attr('x', x).attr('y', y - 7).attr('text-anchor', left ? 'start' : 'end')
    .attr('fill', color).style('font-size', 'calc(10px * var(--txt-scale,1))').text(text);
  const box = title.node().getBBox();
  label.insert('rect', 'text').attr('class', 'route-label-bg').attr('x', box.x - 4).attr('y', box.y - 2)
    .attr('width', box.width + 8).attr('height', box.height + 4).attr('rx', 3)
    .attr('fill', 'var(--panel-bg)').attr('stroke', color).attr('stroke-width', 0.5);
}

export function drawHubRoutes(layer, layout, gateway, bySubnet, point, selectedSubnet) {
  const ranges = destinations(bySubnet, selectedSubnet);
  if (!ranges.length) return;
  const color = gcv(gateway.type);
  const left = layout.isHub;
  const edge = left ? layout.x : layout.x + layout.w;
  const port = point.x + (left ? point.radius : -point.radius);
  const lane = (edge + port) / 2;
  for (const row of layout.subs) {
    const subnetId = row.sub?.SubnetId;
    if (!bySubnet.has(subnetId) || (selectedSubnet && subnetId !== selectedSubnet)) continue;
    const x = left ? row.x : row.x + row.w;
    const y = row.y + row.h / 2;
    const path = 'M' + x + ',' + y + ' H' + lane + ' V' + point.y + ' H' + port;
    layer.append('path').attr('class', 'route-trunk animated').attr('data-sid', subnetId)
      .attr('data-gid', gateway.id).attr('d', path).attr('stroke', color).style('stroke-width', 2.5);
  }
  drawCaption(layer, gateway.id, caption(ranges, gateway.type), port + (left ? 5 : -5), point.y, left, color);
}
