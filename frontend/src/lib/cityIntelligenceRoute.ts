export const cityIntelligencePath = '/the-numbers/market/city-intelligence/';
export const viewNames = ['Map', 'Bar chart', 'Column chart', 'Pie chart', 'Timeline chart', 'Histogram', 'Combo chart', 'Scatter chart', 'Table'] as const;
export type AssessmentView = (typeof viewNames)[number];
export const emptyFilters = { class: 'all', tax_class: '', ward: '', min_value: '', max_value: '' };

const viewSlug = (view: AssessmentView) => view.toLowerCase().replaceAll(' ', '-');
const aggregations = ['none', 'clusters', 'heat', 'region'];

export type CityIntelligenceRoute = {
  view: AssessmentView;
  neighbourhood: string;
  address: string;
  filters: typeof emptyFilters;
  aggregation: string;
};

function decode(segment = '') {
  try { return decodeURIComponent(segment); } catch { return ''; }
}

export function readCityIntelligenceRoute(location: Pick<Location, 'pathname' | 'search'>): CityIntelligenceRoute {
  const [slug, neighbourhood, address] = location.pathname.slice(cityIntelligencePath.length).split('/');
  const params = new URLSearchParams(location.search);
  const assessmentClass = (params.get('class') ?? '').trim().slice(0, 80);
  const value = (name: string) => {
    const raw = params.get(name) ?? '';
    return /^\d{1,12}$/.test(raw) ? raw : '';
  };
  const min = value('min_value');
  const max = value('max_value');
  const validRange = !min || !max || Number(min) <= Number(max);
  const aggregation = params.get('aggregation') ?? '';
  return {
    view: viewNames.find(view => viewSlug(view) === slug) ?? 'Map',
    neighbourhood: neighbourhood === 'all' ? '' : decode(neighbourhood).slice(0, 200),
    address: decode(address).slice(0, 90),
    filters: {
      class: assessmentClass || 'all',
      tax_class: (params.get('tax_class') ?? '').trim().slice(0, 80),
      ward: (params.get('ward') ?? '').slice(0, 80),
      min_value: validRange ? min : '',
      max_value: validRange ? max : '',
    },
    aggregation: aggregations.includes(aggregation) ? aggregation : 'none',
  };
}

export function updateCityIntelligenceRoute(patch: Partial<CityIntelligenceRoute>) {
  const state = { ...readCityIntelligenceRoute(window.location), ...patch };
  const segments = [viewSlug(state.view)];
  const address = /^\.{1,2}$/.test(state.address) ? '' : state.address;
  if (state.neighbourhood || address) {
    segments.push(encodeURIComponent(state.neighbourhood || 'all'));
    if (address) segments.push(encodeURIComponent(address));
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(state.filters)) {
    if (value && value !== emptyFilters[key as keyof typeof emptyFilters]) params.set(key, value);
  }
  if (state.aggregation !== 'none') params.set('aggregation', state.aggregation);
  const path = `${cityIntelligencePath}${segments.join('/')}/${params.size ? '?' + params : ''}`;
  if (path !== window.location.pathname + window.location.search) window.history.pushState(null, '', path);
}
