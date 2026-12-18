-- Vigencia por día de la semana para platos de la carta (promociones).
-- `activeDays` guarda días ISO (1=lunes .. 7=domingo) separados por coma;
-- NULL o vacío significa todos los días.
ALTER TABLE "MenuItem" ADD COLUMN "activeDays" TEXT;

-- Categoría Promos (visible en la barra del POS solo cuando hay promos
-- vigentes ese día; el catálogo lo filtra por `activeDays`).
INSERT OR IGNORE INTO "Category" (
    "key", "name", "slug", "iconName", "color", "imageUrl",
    "order", "isActive", "visibleInBar", "station", "createdAt", "updatedAt"
) VALUES (
    'PROMOS', 'Promos', 'promos', 'Sparkles', '#F43F5E', NULL,
    (SELECT COALESCE(MAX("order"), 0) + 1 FROM "Category"),
    1, 1, 'COCINA', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);

-- Promo de los jueves: 2 milanesas de pollo por Bs 60 con tres variantes.
INSERT OR IGNORE INTO "MenuItem" (
    "id", "name", "category", "price", "description", "available",
    "activeDays", "enMenuDelDia", "menuDelDiaDate", "imageUrl",
    "isMixtas", "requiredSauces", "sortOrder", "createdAt", "updatedAt"
) VALUES (
    'promo_jueves_2_milanesas_pollo',
    '2 Milanesas de Pollo',
    'PROMOS',
    60,
    'Promoción de los jueves: 2 milanesas de pollo por Bs 60.',
    1,
    '4',
    0,
    NULL,
    NULL,
    0,
    NULL,
    1,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO "MenuItemOption" (
    "id", "menuItemId", "name", "price", "requiredSauces", "sortOrder", "createdAt"
) VALUES
    ('promo_jueves_2_milanesas_pollo_napolitanas', 'promo_jueves_2_milanesas_pollo', '2 Napolitanas', 60, NULL, 1, CURRENT_TIMESTAMP),
    ('promo_jueves_2_milanesas_pollo_milapizzas', 'promo_jueves_2_milanesas_pollo', '2 Milapizzas', 60, NULL, 2, CURRENT_TIMESTAMP),
    ('promo_jueves_2_milanesas_pollo_mixta', 'promo_jueves_2_milanesas_pollo', 'Mixta (1 Napolitana + 1 Milapizza)', 60, NULL, 3, CURRENT_TIMESTAMP);
