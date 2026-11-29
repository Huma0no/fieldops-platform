require('dotenv').config({ path: '.env.test' });

// Photo uploads in tests go to a throwaway folder, never the repository.
process.env.PHOTO_STORAGE_DIR ??= require('path').join(require('os').tmpdir(), 'fieldops-test-photos');
// Intake route PDFs (kept while a batch is unreleased) likewise.
process.env.INTAKE_STORAGE_DIR ??= require('path').join(require('os').tmpdir(), 'fieldops-test-intake');

// supertest wraps the app in http.createServer(app), calls listen(0), which binds
// every interface (IPv6 `::`), and sends to 127.0.0.1:<port>. On macOS another
// process can already own 127.0.0.1:<port> (listening sockets use SO_REUSEADDR),
// so the request reaches that process: a stray 400/404, an empty body or a hang
// (the full suite's intermittent failures, Day 3). The test server is bound to
// 127.0.0.1, where no other process can hold the port. That bind is asynchronous
// (Node resolves the host first), so the URL is set once the server listens,
// before superagent sends anything in end(). The earlier patch on Express's
// app.listen never applied: supertest calls http.Server's listen.
// Tests that start the app themselves (app.listen(0)) get the same binding.
const { application } = require('express');
const appListen = application.listen;
application.listen = function (port, ...rest) {
  if (port === 0 && typeof rest[0] !== 'string') return appListen.call(this, 0, '127.0.0.1', ...rest);
  return appListen.call(this, port, ...rest);
};
const Test = require('supertest/lib/test');
const serverAddress = Test.prototype.serverAddress;
Test.prototype.serverAddress = function (app, path) {
  if (app.address()) return serverAddress.call(this, app, path);
  this._server = app.listen(0, '127.0.0.1');
  this._listening = new Promise(resolve => this._server.once('listening', resolve));
  this._listeningPath = path;
  return `http://127.0.0.1:0${path}`;
};
const end = Test.prototype.end;
Test.prototype.end = function (fn) {
  if (!this._listening) return end.call(this, fn);
  const listening = this._listening;
  this._listening = null;
  listening.then(() => {
    this.url = `http://127.0.0.1:${this._server.address().port}${this._listeningPath}`;
    end.call(this, fn);
  });
  return this;
};
