export const SECURITY_QUESTIONS = [
  { id: 'created', question: 'When was MiniLikha created?' },
  { id: 'admin-last-name', question: 'What is the last name of the MiniLikha Super Admin?' },
  { id: 'head-office', question: 'In which city is the MiniLikha head office located?' },
  { id: 'first-organization', question: 'What was MiniLikha’s first organization?' },
  { id: 'invoice-prefix', question: 'What invoice prefix does MiniLikha use?' },
]

export const defaultSecurityAnswers = () =>
  Object.fromEntries(SECURITY_QUESTIONS.map(item => [item.id, '']))
