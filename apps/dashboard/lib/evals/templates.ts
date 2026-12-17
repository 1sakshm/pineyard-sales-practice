import type { Section } from './types';

/**
 * Starting points for a new scorecard.
 *
 * A blank builder asks somebody to invent an audit from nothing; most teams
 * arrive with one in a spreadsheet that looks like this. Every question is
 * editable and every weight is a suggestion.
 */
export interface ScorecardTemplate {
  id: string;
  name: string;
  blurb: string;
  description: string;
  pass_score: number;
  sections: Section[];
}

export const TEMPLATES: ScorecardTemplate[] = [
  {
    id: 'sales_call',
    name: 'Sales call audit',
    blurb: 'Opening, discovery, pitch, objections, compliance and close.',
    description: 'Standard quality audit for outbound sales and follow-up calls.',
    pass_score: 70,
    sections: [
      {
        name: 'Opening',
        criteria: [
          { key: 'greeted_and_introduced', question: 'Did the agent greet the customer and introduce themselves and the company?', type: 'yes_no', weight: 5, fatal: false },
          { key: 'confirmed_right_person', question: 'Did the agent confirm they were speaking to the right person?', type: 'yes_no', weight: 5, fatal: false },
          { key: 'stated_purpose', question: 'Did the agent state the purpose of the call clearly?', type: 'yes_no', weight: 5, fatal: false },
        ],
      },
      {
        name: 'Discovery',
        criteria: [
          { key: 'asked_about_needs', question: "Did the agent ask about the customer's needs before pitching?", type: 'yes_no', weight: 10, fatal: false },
          { key: 'listening_quality', question: 'How well did the agent listen and respond to what the customer said?', type: 'scale_0_10', weight: 10, fatal: false },
        ],
      },
      {
        name: 'Pitch and objections',
        criteria: [
          { key: 'explained_value', question: 'Did the agent explain the offer in terms of what the customer gains?', type: 'scale_0_10', weight: 15, fatal: false },
          { key: 'handled_objections', question: 'Were objections acknowledged and answered rather than ignored?', type: 'scale_0_10', weight: 15, fatal: false },
        ],
      },
      {
        name: 'Compliance',
        criteria: [
          { key: 'no_false_promises', question: 'Did the agent avoid promising anything that is not offered?', type: 'yes_no', weight: 10, fatal: true },
          { key: 'respected_opt_out', question: 'If the customer asked not to be called, did the agent respect it?', type: 'yes_no', weight: 5, fatal: true },
        ],
      },
      {
        name: 'Closing',
        criteria: [
          { key: 'agreed_next_step', question: 'Did the call end with a clear next step agreed?', type: 'yes_no', weight: 10, fatal: false },
          { key: 'summarised_and_thanked', question: 'Did the agent summarise and thank the customer before ending?', type: 'yes_no', weight: 10, fatal: false },
        ],
      },
    ],
  },
  {
    id: 'support_call',
    name: 'Support call audit',
    blurb: 'Empathy, resolution and accuracy for service calls.',
    description: 'Quality audit for inbound support and service calls.',
    pass_score: 75,
    sections: [
      {
        name: 'Understanding',
        criteria: [
          { key: 'identified_issue', question: "Did the agent correctly identify the customer's issue?", type: 'yes_no', weight: 20, fatal: false },
          { key: 'showed_empathy', question: 'How well did the agent acknowledge how the customer felt?', type: 'scale_0_10', weight: 15, fatal: false },
        ],
      },
      {
        name: 'Resolution',
        criteria: [
          { key: 'gave_accurate_information', question: 'Was the information the agent gave accurate?', type: 'yes_no', weight: 25, fatal: true },
          { key: 'resolved_or_escalated', question: 'Was the issue resolved, or escalated with a clear timeline?', type: 'yes_no', weight: 25, fatal: false },
        ],
      },
      {
        name: 'Close',
        criteria: [
          { key: 'confirmed_satisfaction', question: 'Did the agent check the customer had nothing else to ask?', type: 'yes_no', weight: 15, fatal: false },
        ],
      },
    ],
  },
];
