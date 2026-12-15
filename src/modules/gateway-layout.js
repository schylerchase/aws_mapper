// Per-VPC gateway circles share one vertical lane. Prefer an existing
// subnet junction, while reserving enough clearance for neighboring circles.
export function subnetRouteY(subnet, shared = false) {
  return shared ? subnet.y + subnet.h - 6 : subnet.y + 6;
}

function collectGatewayPorts(subnets, routeTables) {
  const ports = new Map();
  for (const subnet of subnets) {
    if (!subnet.sub) continue;
    const routes = routeTables[subnet.sub.SubnetId]?.Routes || [];
    for (const route of routes) {
      const id = route.GatewayId || route.NatGatewayId || route.TransitGatewayId || route.VpcPeeringConnectionId;
      if (!id || id === 'local') continue;
      if (!ports.has(id)) ports.set(id, new Set());
      ports.get(id).add(subnetRouteY(subnet));
    }
  }
  return ports;
}

function rankJunctions(ports) {
  const sorted = Array.from(ports || []).sort((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  const midpoint = (sorted[0] + sorted[sorted.length - 1]) / 2;
  return sorted.map((y, i) => ({y, rank: Math.abs(i - middle)}))
    .sort((a, b) => a.rank - b.rank || Math.abs(a.y - midpoint) - Math.abs(b.y - midpoint))
    .map(port => port.y);
}

function fitLane(lane, top, bottom, gap) {
  let next = top;
  return lane.map(({gw, candidates, preferred}, i) => {
    const last = bottom - (lane.length - 1 - i) * gap;
    const anchor = candidates.find(y => y >= next && y <= last);
    const gy = anchor ?? Math.min(last, Math.max(next, preferred));
    next = gy + gap;
    return {gw, gy};
  });
}


// A gateway with only one port cannot choose another subnet to stay straight.
// Reserve that port when the lane can still fit all the other gateways.
function placeLane(lane, top, bottom, gap) {
  const initial = fitLane(lane, top, bottom, gap);
  const canReserve = row => row.candidates.length === 1 && row.preferred >= top && row.preferred <= bottom &&
    Math.floor((row.preferred - top) / gap) + Math.floor((bottom - row.preferred) / gap) >= lane.length - 1;
  const displaced = lane.find((row, i) => canReserve(row) && Math.abs(initial[i].gy - row.preferred) > 0.01);
  if (!displaced) return initial;

  const fixed = lane.find((row, i) => canReserve(row) && initial[i].gy === row.preferred) || displaced;
  const y = fixed.preferred;
  const others = lane.filter(row => row !== fixed);
  const leftSlots = Math.floor((y - top) / gap), rightSlots = Math.floor((bottom - y) / gap);
  const split = Math.min(leftSlots, Math.max(others.length - rightSlots, others.filter(row => row.preferred < y).length));
  return [
    ...placeLane(others.slice(0, split), top, y - gap, gap),
    {gw:fixed.gw, gy:y},
    ...placeLane(others.slice(split), y + gap, bottom, gap)
  ];
}

export function positionVpcGateways(vpc, gateways, routeTables, radius, minGap) {
  const ports = collectGatewayPorts(vpc.subs, routeTables);
  const top = vpc.y + radius + 20, bottom = vpc.y + vpc.h - radius - 10;
  const gap = Math.min(minGap, (bottom - top) / Math.max(1, gateways.length - 1));
  const lane = gateways.map(gw => {
    const candidates = rankJunctions(ports.get(gw.id));
    return {gw, candidates, preferred: candidates[0] ?? bottom};
  }).sort((a, b) => a.preferred - b.preferred);
  return placeLane(lane, top, bottom, gap);
}
