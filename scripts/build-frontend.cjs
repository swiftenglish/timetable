'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'src', name), 'utf8');
const order = ['validation.js', 'data.js', 'model.js', 'render.js', 'app.js'];
function build() {
  const template = source('index.template.html');
  const inject = (html, marker, value) => {
    if (html.split(marker).length !== 2) throw new Error('Expected exactly one ' + marker);
    return html.replace(marker, () => value);
  };
  const script = order.map(name => source(name).trimEnd()).join('\n\n');
  new vm.Script(script, {filename: 'timetable.bundle.js'});
  return inject(inject(template, '<!-- TIMETABLE_STYLES -->',
    '<style>\n' + source('styles.css').trimEnd() + '\n</style>'),
    '<!-- TIMETABLE_SCRIPT -->', '<script>\n' + script + '\n</script>');
}
if (require.main === module) {
  const target = path.join(root, 'index.html');
  const next = build();
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(target, 'utf8') !== next) {
      console.error('index.html is out of sync. Run node scripts/build-frontend.cjs.');
      process.exitCode = 1;
    } else console.log('PASS: generated frontend matches source files.');
  } else {
    fs.writeFileSync(target, next);
    console.log('Generated index.html from src/.');
  }
}
module.exports = {build, order};
