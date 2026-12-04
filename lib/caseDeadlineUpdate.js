export function withDeadlineConcurrency(payload, editingCase) {
  if (!editingCase?.id) return payload;
  const touchesDeadline =
    Object.prototype.hasOwnProperty.call(payload, 'deadline_date') ||
    Object.prototype.hasOwnProperty.call(payload, 'deadline_type');
  if (!touchesDeadline) return payload;
  return {
    ...payload,
    expected_deadline_date: editingCase.deadline_date || null,
    expected_deadline_type: editingCase.deadline_type || null
  };
}
