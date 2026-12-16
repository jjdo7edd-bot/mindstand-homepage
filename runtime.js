/* Mindstand mini runtime: renders the design's {{holes}}, sc-if, sc-for and events in a plain browser. */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function DCLogic(props) {
    this.props = props || {};
    this.state = null;
  }
  DCLogic.prototype.setState = function (patch) {
    var prev = this.state;
    var next = typeof patch === 'function' ? patch(this.state || {}, this.props) : patch;
    this.state = Object.assign({}, this.state || {}, next || {});
    if (this.__queue) this.__queue(prev);
  };
  DCLogic.prototype.forceUpdate = function () { if (this.__queue) this.__queue(this.state); };
  window.DCLogic = DCLogic;

  function lookup(path, scopes, vals) {
    var parts = path.trim().split('.');
    var head = parts[0];
    var cur;
    var found = false;
    for (var i = scopes.length - 1; i >= 0; i--) {
      if (Object.prototype.hasOwnProperty.call(scopes[i], head)) { cur = scopes[i][head]; found = true; break; }
    }
    if (!found) {
      if (head === 'true') return true;
      if (head === 'false') return false;
      cur = vals ? vals[head] : undefined;
    }
    for (var k = 1; k < parts.length; k++) {
      if (cur == null) return undefined;
      cur = cur[parts[k]];
    }
    return cur;
  }

  var HOLE = /\{\{([^}]*)\}\}/g;
  var SINGLE = /^\s*\{\{([^}]*)\}\}\s*$/;

  function interp(str, scopes, vals) {
    return str.replace(HOLE, function (_, p) {
      var v = lookup(p, scopes, vals);
      return v == null || v === false ? '' : String(v);
    });
  }

  function eventFor(name, el) {
    var ev = name.slice(2).toLowerCase();
    if (ev === 'change') {
      var tag = el.localName;
      var type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'textarea' || (tag === 'input' && ['checkbox', 'radio', 'file', 'range'].indexOf(type) < 0)) return 'input';
    }
    if (ev === 'doubleclick') return 'dblclick';
    return ev;
  }

  // Build a fresh virtual-ish DOM (real nodes, detached) from the template.
  function build(tplNode, scopes, vals, out) {
    var kids = tplNode.childNodes;
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3) {
        out.appendChild(document.createTextNode(interp(n.nodeValue, scopes, vals)));
      } else if (n.nodeType === 1) {
        if (n.localName === 'template' && n.getAttribute('data-k') === 'if') {
          var m = SINGLE.exec(n.getAttribute('value') || '');
          var v = m ? lookup(m[1], scopes, vals) : false;
          if (v) build(n.content, scopes, vals, out);
        } else if (n.localName === 'template' && n.getAttribute('data-k') === 'for') {
          var lm = SINGLE.exec(n.getAttribute('list') || '');
          var list = lm ? lookup(lm[1], scopes, vals) : null;
          var as = n.getAttribute('as') || 'item';
          if (list && list.length) {
            for (var j = 0; j < list.length; j++) {
              var sc = {}; sc[as] = list[j]; sc[as + 'Index'] = j;
              build(n.content, scopes.concat([sc]), vals, out);
            }
          }
        } else {
          out.appendChild(buildEl(n, scopes, vals));
        }
      }
    }
    return out;
  }

  function buildEl(n, scopes, vals) {
    var el = n.namespaceURI === SVGNS ? document.createElementNS(SVGNS, n.localName) : document.createElement(n.localName);
    el.__ev = {};
    el.__props = {};
    var attrs = n.attributes;
    for (var i = 0; i < attrs.length; i++) {
      var a = attrs[i];
      var name = a.name;
      var val = a.value;
      if (name.indexOf('hint-') === 0) continue;
      var single = SINGLE.exec(val);
      if (name.indexOf('on') === 0 && single) {
        var fn = lookup(single[1], scopes, vals);
        if (typeof fn === 'function') el.__ev[eventFor(name, n)] = fn;
        continue;
      }
      if (name.indexOf('on') === 0) continue; // never copy inline handlers
      if (single) {
        var v = lookup(single[1], scopes, vals);
        if (name === 'checked' || name === 'selected' || name === 'disabled') { el.__props[name] = !!v; if (name === 'disabled' && v) el.setAttribute('disabled', ''); continue; }
        if (name === 'value' && (n.localName === 'input' || n.localName === 'textarea' || n.localName === 'select')) { el.__props.value = v == null ? '' : String(v); continue; }
        if ((v === false || v == null) && name.indexOf('aria-') !== 0 && name.indexOf('data-') !== 0) continue;
        el.setAttribute(name, String(v));
        continue;
      }
      if (name === 'value' && (n.localName === 'input' || n.localName === 'textarea')) { el.__props.value = interp(val, scopes, vals); continue; }
      el.setAttribute(name, val.indexOf('{{') >= 0 ? interp(val, scopes, vals) : val);
    }
    if (n.localName === 'template') {
      el.content.appendChild(n.content.cloneNode(true));
    } else {
      build(n, scopes, vals, el);
    }
    return el;
  }

  function bindEvents(target, evMap) {
    target.__ev = evMap || {};
    if (!target.__bound) target.__bound = {};
    Object.keys(target.__ev).forEach(function (type) {
      if (target.__bound[type]) return;
      target.__bound[type] = true;
      target.addEventListener(type, function (e) {
        var f = target.__ev && target.__ev[type];
        if (f) return f(e);
      });
    });
  }

  function applyProps(el, props) {
    if (!props) return;
    if ('value' in props && el.value !== props.value) el.value = props.value;
    if ('checked' in props && el.checked !== props.checked) el.checked = props.checked;
    if ('selected' in props) el.selected = props.selected;
  }

  function syncAttrs(oldEl, newEl) {
    var na = newEl.attributes, oa = oldEl.attributes, i;
    for (i = oa.length - 1; i >= 0; i--) {
      var nm = oa[i].name;
      if (!newEl.hasAttribute(nm)) oldEl.removeAttribute(nm);
    }
    for (i = 0; i < na.length; i++) {
      if (oldEl.getAttribute(na[i].name) !== na[i].value) oldEl.setAttribute(na[i].name, na[i].value);
    }
  }

  function same(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.localName === b.localName && a.namespaceURI === b.namespaceURI));
  }

  function materialize(node) {
    // bind events/props on a freshly built subtree being inserted
    if (node.nodeType === 1) {
      bindEvents(node, node.__ev);
      applyProps(node, node.__props);
      for (var c = node.firstChild; c; c = c.nextSibling) materialize(c);
    }
  }

  function morph(oldParent, newParent) {
    var oldKids = Array.prototype.slice.call(oldParent.childNodes);
    var newKids = Array.prototype.slice.call(newParent.childNodes);
    for (var i = 0; i < newKids.length; i++) {
      var nk = newKids[i], ok = oldKids[i];
      if (ok && same(ok, nk)) {
        if (nk.nodeType === 3) { if (ok.nodeValue !== nk.nodeValue) ok.nodeValue = nk.nodeValue; }
        else if (nk.nodeType === 1) {
          syncAttrs(ok, nk);
          bindEvents(ok, nk.__ev);
          if (nk.localName === 'template') { /* leave */ }
          else morph(ok, nk);
          applyProps(ok, nk.__props);
        }
      } else {
        materialize(nk);
        if (ok) oldParent.replaceChild(nk, ok);
        else oldParent.appendChild(nk);
      }
    }
    for (var j = newKids.length; j < oldKids.length; j++) {
      if (oldKids[j].parentNode === oldParent) oldParent.removeChild(oldKids[j]);
    }
  }

  window.mountDesign = function (opts) {
    var tpl = document.getElementById(opts.template);
    var root = document.getElementById(opts.root);
    var Comp = opts.component;
    var inst = new Comp(opts.props || {});
    var pending = false, prevState = null, mounted = false;
    function render() {
      var vals = inst.renderVals ? inst.renderVals() : {};
      var frag = document.createElement('div');
      build(tpl.content, [], vals, frag);
      morph(root, frag);
    }
    inst.__queue = function (prev) {
      if (!pending) prevState = prev;
      if (pending) return;
      pending = true;
      Promise.resolve().then(function () {
        pending = false;
        render();
        if (mounted && inst.componentDidUpdate) {
          try { inst.componentDidUpdate(inst.props, prevState); } catch (e) { console.error(e); }
        }
      });
    };
    render();
    mounted = true;
    if (inst.componentDidMount) inst.componentDidMount();
    window.addEventListener('pagehide', function () { if (inst.componentWillUnmount) inst.componentWillUnmount(); });
    return inst;
  };

  window.parseCSV = function (text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text || '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  };
})();
