// /learn in Arabic (LearnIndex.tsx draws it, over the list of guides; the English source is learnIndex.en.tsx).
import type { GuideText } from './types';

export const LEARN_INDEX_AR: Omit<GuideText, 'Body'> = {
  title: 'تعلّم كود الموسيقى',
  lede: () => <>هذي الأدلة تعلّمك الكود اللي ورا كل لحن، لو تحب تتعمّق وتلعب فيه. كل لحن في شاورما مكتوب كود: أنماط قصيرة من الأصوات والنوتات تعيد نفسها وأنت تغيّرها. ما تحتاجه عشان تسوّي موسيقى، بس هنا تتعلم تقراه وتكتبه.</>,
};
