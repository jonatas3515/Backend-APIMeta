export function withDeadlineConcurrency(payload, editingCase) {
  if (!editingCase?.id) return payload;
  const originalDeadline = editingCase.deadline_date || null;
  const editedDeadline = payload.deadline_date || null;
  const originalType = editingCase.deadline_type || null;
  const editedType = payload.deadline_type || null;
  const deadlineChanged = editedDeadline !== originalDeadline || editedType !== originalType;
  return deadlineChanged
    ? { ...payload, expected_deadline_date: originalDeadline }
    : payload;
}
