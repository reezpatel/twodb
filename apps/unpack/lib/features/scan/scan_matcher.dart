import '../../models.dart';

/// Exact active-code lookup shared by camera and manual paths. No URL interpretation.
List<InventoryItem> scanMatches(Iterable<InventoryItem> items, String rawCode) {
  final code = normalizeCode(rawCode);
  return items.where((item) => !item.archived && item.code == code).toList()
    ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
}

bool archivedOnlyCodeMatch(Iterable<InventoryItem> active, Iterable<InventoryItem> archived, String rawCode) {
  final code = normalizeCode(rawCode);
  return scanMatches(active, code).isEmpty && archived.any((item) => item.archived && item.code == code);
}
