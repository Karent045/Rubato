export const MOODS = [
  { id: 'energy', title: 'Энергия', subtitle: 'Заряд на весь день', colors: ['#ff4d6d', '#7a0d22'] },
  { id: 'calm', title: 'Спокойствие', subtitle: 'Мягко и неспешно', colors: ['#c98aa0', '#2b1520'] },
  { id: 'night', title: 'Ночной город', subtitle: 'После полуночи', colors: ['#6b2240', '#0b0508'] },
  { id: 'sad', title: 'Меланхолия', subtitle: 'Когда грустно', colors: ['#8a5a72', '#1a0e14'] },
  { id: 'focus', title: 'Фокус', subtitle: 'Работа и учёба', colors: ['#b84a5f', '#1c0b10'] },
  { id: 'party', title: 'Вечеринка', subtitle: 'Громче!', colors: ['#ff6b8b', '#5c0a24'] },
  { id: 'romance', title: 'Романтика', subtitle: 'Для двоих', colors: ['#ff8fa8', '#4a0f22'] },
  { id: 'workout', title: 'Тренировка', subtitle: 'Темп и драйв', colors: ['#e63950', '#260409'] },
] as const;
export const MOOD_IDS = MOODS.map((m) => m.id) as [string, ...string[]];
