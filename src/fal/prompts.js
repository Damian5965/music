import { legendPromptDescription } from '../core/legend.js';

export function buildSatellitePrompt() {
  return [
    'Convert this flat-color semantic biome layout map into an ultra-realistic, shadow-free, orthographic top-down satellite aerial photograph of natural Earth terrain.',
    'Follow the exact coastlines, shapes, rivers, mountain ridges, craters, and biome boundaries from the input map with 1:1 pixel alignment.',
    `Color legend: ${legendPromptDescription()}.`,
    'Flat diffuse midday zenith illumination with zero directional cast shadows, zero clouds, zero fog, zero labels, zero borders, and crisp geological micro-detail: granite fractures, scree, snow drifts, dense forest canopies, terraced sandstone strata, coastal shallows, and sandy dunes.',
  ].join(' ');
}

export const DEPTH_PROMPT =
  'Compute an accurate orthographic top-down terrain elevation / metric depth map where mountain peaks are nearest to the camera and ocean trenches/basins are farthest. Treat forests, snow, and rock as solid terrain surfaces without clouds.';

export const NORMALS_PROMPT =
  'Compute a crisp OpenGL tangent-space RGB surface normal map capturing both macro mountain ridges and fine geological erosion gullies, cliff strata, ridges, and dunes. Keep calm open water smooth and flat.';

export const WATER_PROMPT =
  'Segment all open water surfaces including oceans, seas, bays, fjords, lakes, lagoons, and rivers as solid bright mask regions on a dark background.';
