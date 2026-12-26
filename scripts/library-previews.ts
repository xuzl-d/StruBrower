import { mkdirSync, writeFileSync } from 'node:fs';
import { SOLID_TEMPLATES } from '../src/bim/solidTemplates';
import { buildSolidModel } from '../src/bim/solid';
import { renderModels } from './lib/mini-render';

mkdirSync('public/library', { recursive: true });
for (const template of SOLID_TEMPLATES) {
  const model = buildSolidModel(template.build());
  try {
    const [image] = renderModels([model], [{
      name: template.name, azimuth: 300, elevation: 21, zoom: 1.1,
    }], 320, 220);
    if (!image) throw new Error(template.id);
    writeFileSync(`public/library/${template.id}.png`, image);
    console.log(template.name);
  } finally {
    model.geometry.dispose();
  }
}
