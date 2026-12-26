// The Arabic words of the templates (name, description, sound), by id (projects/templates.ts lays them over the
// English ones). The code and ids stay English; a template with no entry stays English.
import type { Words } from '../../landing/layOver';
import type { SongTemplate } from '../templates';

export const TEMPLATES_AR: Readonly<Record<string, Words<Pick<SongTemplate, 'name' | 'description' | 'sound'>>>> = {
  'empty-beat': {
    name: 'إيقاع بسيط',
    description: 'طبلة كيك وهاي هات على 120 BPM. صفحة فاضية فيها نبض.',
    sound: 'بس طبلة كيك وهاي هات، ولا شي غيرها.',
  },
  house: {
    name: 'هاوس',
    description: 'إيقاع رقص ثابت، باص بين الضربات، وكوردات السابعة الصغيرة قصيرة، في أربع مقاطع.',
    sound: 'إيقاع رقص ثابت مع باص ينطّ وكوردات بيانو.',
  },
  ambient: {
    name: 'أمبينت هادي',
    description: 'كوردات السابعة الكبيرة بطيئة، فلتر يتحرك على مهله، وكم نغمة جرس.',
    sound: 'كوردات بطيئة وناعمة تسرح، مع كم نغمة جرس.',
  },
  maqam: {
    name: 'إيقاع مقامي',
    description: 'إيقاع المقسوم على الدربوكة، مع نغمة تشبه العود من مقام الحجاز على D.',
    sound: 'دربوكة على إيقاع المقسوم، تحتها نغمة من مقام الحجاز.',
  },
  breakbeat: {
    name: 'بريك بيت',
    description: 'إيقاع بريك متقطع مع خط باص يتدحرج.',
    sound: 'طبول متقطعة تنطّ فوق باص يتدحرج.',
  },
};
