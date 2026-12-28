import type { WebGLProgramParametersWithUniforms } from 'three';

/**
 * Coat-coloured fur sheen. three's sheen lobe is a soft grazing-angle highlight (the "fur rim light");
 * we keep that, but replace the flat uniform sheen colour with one derived from the texel under it:
 * dark coats get a faint warm brown rim (black fur glows rusty in the light, never blue-grey), white
 * coats a subdued coat-tinted one (so whites stay crisp instead of washing out).
 */
export const COAT_SHEEN_GLSL = /* glsl */ `
#ifdef USE_SHEEN
{
  float coatLuma = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 coatRim = mix( vec3( 0.085, 0.064, 0.05 ), diffuseColor.rgb * 1.05, smoothstep( 0.02, 0.6, coatLuma ) );
  // hair is far less shiny than skin or plastic: on black fur the plain highlight outshone the coat itself
  float gloss = mix( 0.22, 1.0, smoothstep( 0.01, 0.16, coatLuma ) );
  material.specularColorBlended *= gloss;
  material.specularF90 *= gloss;
  material.sheenColor = sheenColor * coatRim * mix( 0.6, 0.3, smoothstep( 0.05, 0.8, coatLuma ) );
}
#endif
`;

export function applyCoatSheen(shader: WebGLProgramParametersWithUniforms): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <lights_physical_fragment>',
    `#include <lights_physical_fragment>\n${COAT_SHEEN_GLSL}`,
  );
}
