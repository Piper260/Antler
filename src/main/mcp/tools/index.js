// src/main/mcp/tools/index.js - every tool an AI client gets. A tool is
//   name, title, description   what the model reads to choose it
//   input                      its arguments (schema.js)
//   effect                     'read' changes nothing, 'write' adds or changes,
//                              'replace' changes the user's own files
//   run(args, context, call)   does it; what it returns is sent as JSON
// The context is made in McpService.js.
const groups = {
  General: require('./general'),
  'Searching and downloading': require('./search'),
  'Datasets, tags and captions': require('./datasets'),
  Images: require('./images'),
  'Image cleanup': require('./cleanup'),
  'Comic panels': require('./comics')
};

const buildTools = () => Object.entries(groups).flatMap(([group, tools]) => tools.map(tool => ({ group, ...tool })));

module.exports = { buildTools };
