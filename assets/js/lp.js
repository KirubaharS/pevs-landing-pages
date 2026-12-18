/* PEVS landing pages: shared script
 * Capture of ad-click IDs and UTM values into hidden fields, form validation,
 * submission to the form endpoint, redirect to the thank-you page and
 * conversion gating. Everything a web developer must set is in PEVS_CONFIG.
 */
(function () {
  'use strict';

  /* ================================================================
   * >>> FORM AND TRACKING HOOK: SET THESE BEFORE GOING LIVE <<<
   * FORM_ENDPOINT  URL that receives the lead (CRM webhook, form
   *                service or PEVS mail script). It must accept a POST of
   *                form data and answer with a 2xx status on success.
   *                Left empty, the page runs in STAGING MODE: nothing is
   *                sent and success is simulated so the flow can be tested.
   * ADS_ID         Google Ads tag ID, e.g. AW-123456789
   * LEAD_LABEL     Conversion label of the "Appointment request" action
   * CALL_LABEL     Conversion label of the "Call from website" action
   *                (Google forwarding number swap on every phone link)
   * PHONE          Number shown on the page; the call-tracking swap
   *                replaces it with a Google forwarding number.
   * ================================================================ */
  var PEVS_CONFIG = window.PEVS_CONFIG = Object.assign({
    FORM_ENDPOINT: '',
    ADS_ID: 'AW-XXXXXXXXX',
    LEAD_LABEL: 'XXXXXXXXXXXXXXXXXXXX',
    CALL_LABEL: 'XXXXXXXXXXXXXXXXXXXX',
    PHONE: '352-307-3690'
  }, window.PEVS_CONFIG || {});

  var LIVE_TAG = /^AW-\d+$/.test(PEVS_CONFIG.ADS_ID);
  var STAGING = !PEVS_CONFIG.FORM_ENDPOINT;
  var KEY = 'pevs_lead_pending';

  function store(type) { try { return window[type]; } catch (e) { return null; } }
  var ss = store('sessionStorage'), ls = store('localStorage');
  function get(s, k) { try { return s ? s.getItem(k) : null; } catch (e) { return null; } }
  function set(s, k, v) { try { if (s) s.setItem(k, v); return !!s; } catch (e) { return false; } }
  function del(s, k) { try { if (s) s.removeItem(k); } catch (e) {} }

  /* ---------- Google tag (loads only once a real AW- ID is set) ---------- */
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  if (LIVE_TAG) {
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + PEVS_CONFIG.ADS_ID;
    document.head.appendChild(s);
    gtag('js', new Date());
    gtag('config', PEVS_CONFIG.ADS_ID);
    /* Website call conversion: Google swaps the number in every phone link */
    gtag('config', PEVS_CONFIG.ADS_ID + '/' + PEVS_CONFIG.CALL_LABEL, { phone_conversion_number: PEVS_CONFIG.PHONE });
  }

  /* ---------- Ad-click and UTM capture ---------- */
  var FIELDS = ['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
  var params = new URLSearchParams(location.search);
  var saved = {};
  try { saved = JSON.parse(get(ss, 'pevs_attr') || '{}') || {}; } catch (e) { saved = {}; }
  var attr = {};
  FIELDS.forEach(function (f) {
    var v = (params.get(f) || saved[f] || '').slice(0, 300);
    if (v) attr[f] = v;
  });
  // Ad group ID comes from utm_content ({adgroupid} in the tracking template)
  attr.ad_group_id = attr.utm_content || '';
  attr.landing_page = location.origin + location.pathname + location.search;
  set(ss, 'pevs_attr', JSON.stringify(attr));

  /* Page 1 headline swap (?h=) runs inline right after the H1, so the
     swapped headline paints first with no flash. See the page source. */

  /* ---------- Form ---------- */
  var form = document.getElementById('lead');
  if (form) {
    Object.keys(attr).forEach(function (k) {
      var el = form.querySelector('input[name="' + k + '"]');
      if (el) el.value = attr[k];
    });
    var alertBox = document.getElementById('form-alert');
    var btn = form.querySelector('button[type=submit]');
    var rules = {
      name: function (v) { return v.trim().length >= 2 || 'Please enter your name.'; },
      phone: function (v) { return v.replace(/\D/g, '').length >= 10 || 'Please enter a phone number with area code.'; },
      email: function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) || 'Please enter a valid email address.'; },
      need: function (v) { return !!v || 'Please choose what your horse needs.'; },
      client: function (v) { return !!v || 'Please tell us if you are a new or existing client.'; }
    };
    function check(el) {
      var fn = rules[el.name]; if (!fn) return true;
      var res = fn(el.value), box = el.closest('.fld'), msg = box && box.querySelector('.err');
      var ok = res === true;
      if (box) box.classList.toggle('bad', !ok);
      el.setAttribute('aria-invalid', ok ? 'false' : 'true');
      if (msg) msg.textContent = ok ? '' : res;
      return ok;
    }
    form.addEventListener('blur', function (e) { if (e.target.name in rules && e.target.value) check(e.target); }, true);
    // Re-check a flagged field as the visitor types, so error messages clear
    // before they reach the button and the layout does not jump under the tap.
    ['input', 'change'].forEach(function (t) {
      form.addEventListener(t, function (e) { if (e.target.closest('.bad')) check(e.target); });
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      alertBox.classList.remove('on');
      var first = null;
      Object.keys(rules).forEach(function (n) {
        var el = form.elements[n];
        if (el && !check(el) && !first) first = el;
      });
      if (first) { first.focus(); return; }
      if (btn.getAttribute('aria-busy') === 'true') return;
      btn.setAttribute('aria-busy', 'true');
      var label = btn.textContent; btn.textContent = 'Sending…';

      var data = new FormData(form);
      var txid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : 'pevs-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
      data.append('transaction_id', txid);
      data.append('submitted_at', new Date().toISOString());

      var send = STAGING
        ? new Promise(function (res) { // staging: ?test=fail simulates a failed send
            setTimeout(function () { res({ ok: params.get('test') !== 'fail', status: 500 }); }, 600); })
        : fetch(PEVS_CONFIG.FORM_ENDPOINT, { method: 'POST', body: data, headers: { Accept: 'application/json' } });

      send.then(function (r) {
        if (!r.ok) throw new Error('status ' + r.status);
        // Only a real, successful submission sets this flag. The thank-you
        // page fires the conversion once, then clears it.
        set(ss, KEY, JSON.stringify({ id: txid, t: Date.now(), need: data.get('need') || '', page: location.pathname }));
        form.reset();
        location.href = form.getAttribute('data-thankyou');
      }).catch(function () {
        btn.removeAttribute('aria-busy'); btn.textContent = label;
        alertBox.innerHTML = 'Sorry, your request did not go through. Please try again, or call us at <a href="tel:+13523073690">' + PEVS_CONFIG.PHONE + '</a>.';
        alertBox.classList.add('on');
        try { alertBox.focus(); } catch (e) {}
      });
    });
  }

  /* ---------- Thank-you page: conversion gating ---------- */
  var ty = document.getElementById('ty');
  if (ty) {
    var raw = get(ss, KEY), lead = null;
    try { lead = raw ? JSON.parse(raw) : null; } catch (e) { lead = null; }
    del(ss, KEY); // a refresh or back-and-forward never counts twice
    var fired = [];
    try { fired = JSON.parse(get(ls, 'pevs_fired') || '[]'); } catch (e) { fired = []; }
    var fresh = lead && lead.id && (Date.now() - lead.t) < 30 * 60 * 1000 && fired.indexOf(lead.id) < 0;
    var status = document.getElementById('ty-status');
    if (fresh) {
      if (LIVE_TAG) {
        gtag('event', 'conversion', { send_to: PEVS_CONFIG.ADS_ID + '/' + PEVS_CONFIG.LEAD_LABEL, transaction_id: lead.id });
      }
      fired.push(lead.id); set(ls, 'pevs_fired', JSON.stringify(fired.slice(-20)));
      if (status) status.textContent = (LIVE_TAG ? 'Conversion sent' : 'Staging: conversion would fire now (no Google Ads ID set)') + ' · transaction ID ' + lead.id;
    } else if (status) {
      status.textContent = 'No conversion: this visit did not follow a form submission (direct visit or refresh).';
    }
    ty.setAttribute('data-converted', fresh ? 'yes' : 'no');
  }

  /* ---------- Mobile call bar: hidden while the hero buttons are on screen
     and while the visitor is typing (so it never covers a field) ---------- */
  var bar = document.querySelector('.callbar'), heroActs = document.querySelector('.hero .actions');
  if (bar) {
    var heroIn = false, typing = false;
    var upd = function () { bar.classList.toggle('off', heroIn || typing); };
    if (heroActs && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { heroIn = es[0].isIntersecting; upd(); }).observe(heroActs);
    }
    document.addEventListener('focusin', function (e) { if (e.target.matches('input,select,textarea')) { typing = true; upd(); } });
    document.addEventListener('focusout', function (e) { if (e.target.matches('input,select,textarea')) { typing = false; setTimeout(upd, 50); } });
  }

  /* ---------- Staging banner ---------- */
  var stg = document.getElementById('stg');
  if (stg && (STAGING || !LIVE_TAG)) stg.hidden = false;
})();
