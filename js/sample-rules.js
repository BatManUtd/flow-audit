/**
 * flow-audit sample-rules.js
 *
 * Three preset example rules wired to the sample CSV's real headers
 * (contact_id, first_name, last_name, email, company, lifecycle_stage,
 * plan, lead_score, signup_date, last_activity_date, country,
 * acquisition_source, email_opt_in, notes). Loaded verbatim by the
 * "Load sample data" button — see js/app.js.
 */
(function (root) {
  'use strict';

  function id(prefix) {
    return prefix + '_' + Math.random().toString(36).slice(2, 9);
  }

  function buildSampleRules() {
    return [
      {
        id: id('rule'),
        name: 'High-intent MQLs (opted in)',
        actionLabel: 'Enroll in "Sales Handoff" sequence',
        active: true,
        root: {
          type: 'group',
          id: id('grp'),
          op: 'AND',
          children: [
            { type: 'condition', id: id('c'), field: 'lifecycle_stage', operator: 'equals', value: 'mql' },
            { type: 'condition', id: id('c'), field: 'lead_score', operator: '>', value: '50' },
            { type: 'condition', id: id('c'), field: 'email_opt_in', operator: 'equals', value: 'true' }
          ]
        },
        suppression: { enabled: false, field: 'email', list: [], listRaw: '' }
      },
      {
        id: id('rule'),
        name: 'Enterprise or Pro customers, active recently',
        actionLabel: 'Add to "Expansion Play" audience',
        active: true,
        root: {
          type: 'group',
          id: id('grp'),
          op: 'AND',
          children: [
            {
              type: 'group',
              id: id('grp'),
              op: 'OR',
              children: [
                { type: 'condition', id: id('c'), field: 'plan', operator: 'equals', value: 'enterprise' },
                { type: 'condition', id: id('c'), field: 'plan', operator: 'equals', value: 'pro' }
              ]
            },
            { type: 'condition', id: id('c'), field: 'lifecycle_stage', operator: 'equals', value: 'customer' }
          ]
        },
        suppression: { enabled: true, field: 'notes', list: ['do-not-contact candidate'], listRaw: 'do-not-contact candidate' }
      },
      {
        id: id('rule'),
        name: 'Cold leads missing key data',
        actionLabel: 'Route to data-cleanup queue (do not email)',
        active: true,
        root: {
          type: 'group',
          id: id('grp'),
          op: 'OR',
          children: [
            { type: 'condition', id: id('c'), field: 'email', operator: 'is_empty' },
            { type: 'condition', id: id('c'), field: 'lead_score', operator: 'is_empty' },
            { type: 'condition', id: id('c'), field: 'company', operator: 'is_empty' }
          ]
        },
        suppression: { enabled: false, field: '', list: [], listRaw: '' }
      }
    ];
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { buildSampleRules: buildSampleRules };
  } else {
    root.FlowAuditSampleRules = { buildSampleRules: buildSampleRules };
  }
})(typeof self !== 'undefined' ? self : this);
