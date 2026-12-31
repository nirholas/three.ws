'use strict';

// html-loader loads its minifier with require(), but html-minifier only exports an ES module.
exports.minify = async (html, options) => {
  const { minify } = await import('html-minifier');
  return minify(html, options);
};
