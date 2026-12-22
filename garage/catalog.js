// Каталог: массовые модели в Москве и регламенты замены.
// Значения: [пробег в км, срок в месяцах]. Пробел в данных = общий интервал из приложения.
// Источники регламентов указаны у каждой записи. Мастер должен сверить таблицу перед запуском.

const REG_SOURCES = {
  autoru: 'каталог регламентов ТО auto.ru',
  avtogermes: 'регламент официального дилера «АвтоГЕРМЕС»',
  rg: 'регламент Toyota (Российская газета)',
  avtovaz: 'регламент АвтоВАЗа (Autonews, «За рулём»)',
  zr: '«За рулём»',
  drive2: 'регламент Haval (drive2)',
};

// Интервалы по марке: только там, где межсервисный интервал марки подтверждён источником
const BRAND_REG = {
  'Kia':    { src: 'avtogermes', items: { oil: [15000, 12] } },
  'Toyota': { src: 'rg',         items: { oil: [10000, 12] } },
  'Lada':   { src: 'avtovaz',    items: { oil: [15000, 12] } },
  'Belgee': { src: 'avtogermes', items: { oil: [10000, 12], air: [20000, 24], atf: [60000, 0] } },
};

// Интервалы по модели (самое свежее поколение из найденного регламента)
const MODEL_REG = {
  'Kia|Rio':              { gen: 'Rio IV', src: 'autoru', items: { oil: [15000, 12], air: [45000, 36], coolant: [45000, 36], atf: [90000, 72], cabin: [15000, 12], brake: [30000, 24] } },
  'Hyundai|Solaris':      { gen: 'Solaris II', src: 'autoru', items: { oil: [15000, 12], air: [15000, 12], cabin: [15000, 12], plugs: [30000, 24], brake: [30000, 24], coolant: [120000, 96] } },
  'Volkswagen|Polo':      { gen: 'Polo (РФ)', src: 'autoru', items: { oil: [15000, 12], cabin: [15000, 12], plugs: [30000, 24], fuel: [30000, 24], brake: [30000, 24] } },
  'Skoda|Octavia':        { gen: 'Octavia A8', src: 'autoru', items: { oil: [15000, 12], air: [30000, 24], plugs: [30000, 24], fuel: [30000, 24] } },
  'Nissan|X-Trail':       { gen: 'X-Trail IV', src: 'autoru', items: { oil: [15000, 12], air: [30000, 24], fuel: [30000, 24] } },
  'Nissan|Qashqai':       { gen: 'Qashqai III', src: 'autoru', items: { oil: [15000, 12], air: [30000, 24], cabin: [30000, 24], plugs: [30000, 24], brake: [30000, 24], coolant: [90000, 72], atf: [60000, 48] } },
  'Renault|Duster':       { gen: 'Duster II', src: 'autoru', items: { oil: [15000, 12], air: [15000, 12], cabin: [15000, 12], plugs: [30000, 24], fuel: [30000, 24], brake: [90000, 72], coolant: [90000, 72], belt: [90000, 72] } },
  'Mitsubishi|Outlander': { gen: 'Outlander IV', src: 'autoru', items: { oil: [15000, 12], air: [30000, 24], fuel: [30000, 24], brake: [30000, 24] } },
  'Mazda|CX-5':           { gen: 'CX-5 II', src: 'autoru', items: { air: [45000, 24], coolant: [90000, 48], atf: [45000, 36] } },
  'Haval|Jolion':         { gen: 'Jolion 2023–2026', src: 'autoru', items: { oil: [15000, 12], air: [15000, 12], cabin: [15000, 12], brake: [45000, 24], coolant: [100000, 60], atf: [70000, 60] } },
  'Haval|H6':             { gen: 'H6 III', src: 'autoru', items: { brake: [40000, 24] } },
  'Haval|H9':             { gen: 'H9 I', src: 'autoru', items: { oil: [15000, 12], air: [30000, 24], coolant: [40000, 24] } },
  'Geely|Monjaro':        { gen: 'Monjaro', src: 'autoru', items: { oil: [10000, 12], cabin: [20000, 24], plugs: [40000, 48], brake: [40000, 24], coolant: [90000, 48] } },
  'Geely|Coolray':        { gen: 'Coolray I', src: 'autoru', items: { oil: [10000, 12], brake: [40000, 24], coolant: [90000, 48], atf: [90000, 48] } },
  'Chery|Tiggo 7 Pro Max':{ gen: 'Tiggo 7 Pro Max', src: 'avtogermes', items: { oil: [10000, 12] } },
  'Lada|Granta':          { gen: 'Granta', src: 'zr', items: { plugs: [30000, 0] } },
};

// 100 моделей. top: в топ-10 автопарка Москвы по данным «Автостата» на начало 2025 года
const CATALOG = [
  ['Kia', 'Rio', 1], ['Hyundai', 'Solaris', 1], ['Volkswagen', 'Polo', 1], ['Ford', 'Focus', 1], ['Skoda', 'Octavia', 1],
  ['Nissan', 'X-Trail', 1], ['Toyota', 'Camry', 1], ['Toyota', 'RAV4', 1], ['Volkswagen', 'Tiguan', 1], ['Nissan', 'Qashqai', 1],
  ['Kia', 'Ceed'], ['Kia', 'Cerato'], ['Kia', 'Sportage'], ['Kia', 'Sorento'], ['Kia', 'Optima'], ['Kia', 'K5'], ['Kia', 'Soul'], ['Kia', 'Seltos'], ['Kia', 'Picanto'],
  ['Hyundai', 'Creta'], ['Hyundai', 'Tucson'], ['Hyundai', 'Santa Fe'], ['Hyundai', 'Elantra'], ['Hyundai', 'i30'], ['Hyundai', 'Sonata'],
  ['Volkswagen', 'Passat'], ['Volkswagen', 'Jetta'], ['Volkswagen', 'Touareg'], ['Volkswagen', 'Golf'],
  ['Skoda', 'Rapid'], ['Skoda', 'Kodiaq'], ['Skoda', 'Superb'], ['Skoda', 'Karoq'], ['Skoda', 'Yeti'],
  ['Toyota', 'Corolla'], ['Toyota', 'Land Cruiser Prado'], ['Toyota', 'Land Cruiser'], ['Toyota', 'Highlander'],
  ['Nissan', 'Almera'], ['Nissan', 'Terrano'], ['Nissan', 'Juke'], ['Nissan', 'Murano'], ['Nissan', 'Note'],
  ['Nissan', 'Teana'], ['Nissan', 'Tiida'], ['Nissan', 'Sentra'], ['Nissan', 'Primera'], ['Nissan', 'Micra'], ['Nissan', 'Pathfinder'], ['Nissan', 'Patrol'], ['Nissan', 'Navara'], ['Nissan', 'Leaf'],
  ['Peugeot', '206'], ['Peugeot', '207'], ['Peugeot', '208'], ['Peugeot', '2008'], ['Peugeot', '301'], ['Peugeot', '307'], ['Peugeot', '308'], ['Peugeot', '408'],
  ['Peugeot', '3008'], ['Peugeot', '4008'], ['Peugeot', '5008'], ['Peugeot', '508'], ['Peugeot', 'Partner'], ['Peugeot', 'Traveller'], ['Peugeot', 'Boxer'],
  ['Peugeot', '106'], ['Peugeot', '107'], ['Peugeot', '108'], ['Peugeot', '205'], ['Peugeot', '306'], ['Peugeot', '405'], ['Peugeot', '406'], ['Peugeot', '407'], ['Peugeot', '605'], ['Peugeot', '607'],
  ['Peugeot', '1007'], ['Peugeot', '308 SW'], ['Peugeot', '408 X'], ['Peugeot', '807'], ['Peugeot', 'Expert'], ['Peugeot', 'Rifter'], ['Peugeot', 'Bipper'], ['Peugeot', 'RCZ'], ['Peugeot', 'iOn'],
  ['Hyundai', 'Accent'], ['Hyundai', 'Getz'], ['Hyundai', 'i20'], ['Hyundai', 'i40'], ['Hyundai', 'ix35'], ['Hyundai', 'ix55'], ['Hyundai', 'Matrix'], ['Hyundai', 'Tiburon'], ['Hyundai', 'Veloster'], ['Hyundai', 'Genesis'],
  ['Hyundai', 'Grandeur'], ['Hyundai', 'Equus'], ['Hyundai', 'Kona'], ['Hyundai', 'Venue'], ['Hyundai', 'Bayon'], ['Hyundai', 'Palisade'], ['Hyundai', 'Staria'], ['Hyundai', 'H-1'], ['Hyundai', 'Starex'], ['Hyundai', 'Porter'],
  ['Hyundai', 'Ioniq'], ['Hyundai', 'Ioniq 5'], ['Hyundai', 'Ioniq 6'], ['Hyundai', 'Terracan'], ['Hyundai', 'Trajet'], ['Hyundai', 'Mufasa'], ['Hyundai', 'Custo'], ['Hyundai', 'Santa Cruz'],
  ['Ford', 'Kuga'], ['Ford', 'Mondeo'], ['Ford', 'Fiesta'], ['Ford', 'EcoSport'],
  ['Renault', 'Logan'], ['Renault', 'Sandero'], ['Renault', 'Duster'], ['Renault', 'Kaptur'], ['Renault', 'Arkana'],
  ['Lada', 'Granta'], ['Lada', 'Vesta'], ['Lada', 'Priora'], ['Lada', 'Kalina'], ['Lada', 'Largus'], ['Lada', 'XRAY'], ['Lada', 'Niva Legend'], ['Lada', 'Niva Travel'],
  ['Mitsubishi', 'Outlander'], ['Mitsubishi', 'ASX'], ['Mitsubishi', 'Lancer'], ['Mitsubishi', 'Pajero Sport'],
  ['Mazda', '3'], ['Mazda', '6'], ['Mazda', 'CX-5'],
  ['Chevrolet', 'Cruze'], ['Chevrolet', 'Lacetti'], ['Chevrolet', 'Aveo'], ['Chevrolet', 'Niva'],
  ['Opel', 'Astra'],
  ['Haval', 'Jolion'], ['Haval', 'F7'], ['Haval', 'H6'], ['Haval', 'Dargo'], ['Haval', 'M6'], ['Haval', 'H9'],
  ['Geely', 'Monjaro'], ['Geely', 'Coolray'], ['Geely', 'Atlas Pro'], ['Geely', 'Tugella'], ['Geely', 'Emgrand'],
  ['Chery', 'Tiggo 7 Pro Max'], ['Chery', 'Tiggo 4 Pro'], ['Chery', 'Tiggo 8 Pro Max'],
  ['Belgee', 'X50'], ['Tenet', 'T4'], ['Tenet', 'T4L'], ['Tenet', 'T7'], ['Tenet', 'T8'], ['Tenet', 'T9'], ['Omoda', 'C5'], ['Changan', 'CS35 Plus'], ['Volvo', 'S60'],
  ['Mercedes-Benz', 'E-класс'], ['Mercedes-Benz', 'C-класс'], ['Mercedes-Benz', 'GLE'],
  ['BMW', '3 серии'], ['BMW', '5 серии'], ['BMW', 'X5'],
  ['Audi', 'A6'], ['Audi', 'Q5'],
  ['Lexus', 'RX'],
].map(([brand, model, top]) => ({ brand, model, top: !!top, key: brand + '|' + model }));

// Регламент для выбранной модели: модель важнее марки
function regFor(key) {
  if (!key) return null;
  const [brand] = key.split('|');
  const b = BRAND_REG[brand], m = MODEL_REG[key];
  if (!b && !m) return null;
  const items = {};
  if (b) Object.entries(b.items).forEach(([k, v]) => items[k] = { km: v[0], mo: v[1], src: b.src });
  if (m) Object.entries(m.items).forEach(([k, v]) => items[k] = { km: v[0], mo: v[1], src: m.src });
  return { items, gen: m ? m.gen : null, srcs: [...new Set(Object.values(items).map(i => i.src))] };
}
