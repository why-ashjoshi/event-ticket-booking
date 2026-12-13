// Shared by event discovery and reporting. Only discovery excludes events that have started.
export const eventFilterSql = `
  (:name IS NULL OR instr(lowercase(name), :name) > 0)
  AND (:venue IS NULL OR instr(lowercase(venue), :venue) > 0)
  AND (:category IS NULL OR lowercase(category) = :category)
  AND (:fromDate IS NULL OR starts_at_ms >= :fromDate)
  AND (:toDate IS NULL OR starts_at_ms <= :toDate)
  AND (:minPrice IS NULL OR price_paise >= :minPrice)
  AND (:maxPrice IS NULL OR price_paise <= :maxPrice)
`;
