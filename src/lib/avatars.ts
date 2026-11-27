import mokoenaImg from '../assets/images/pro_lerato_mokoena_1795744908290.jpg';
import thandiImg from '../assets/images/pro_thandi_mabaso_1795744908348.jpg';
import siphoImg from '../assets/images/pro_sipho_khumalo_1795744909541.jpg';
import leratopImg from '../assets/images/pro_lerato_pillay_1795744909019.jpg';
import johnsonImg from '../assets/images/pro_michael_johnson_1795744909385.jpg';
import kagisoImg from '../assets/images/pro_kagiso_ndlovu_1795744911374.jpg';
import naidooImg from '../assets/images/pro_anisha_naidoo_1795744911616.jpg';
import dlaminiImg from '../assets/images/pro_zanele_dlamini_1795744911029.jpg';
import palesaImg from '../assets/images/pro_palesa_mahlangu_1795744911094.jpg';
import bothImg from '../assets/images/pro_sibusiso_ndlovu_1795744911828.jpg';

export const BUNDLED_AVATARS: Record<string, string> = {
  '/avatars/usr_mokoena.jpg': mokoenaImg,
  '/avatars/usr_thandi.jpg': thandiImg,
  '/avatars/usr_sipho.jpg': siphoImg,
  '/avatars/usr_leratop.jpg': leratopImg,
  '/avatars/usr_johnson.jpg': johnsonImg,
  '/avatars/usr_kagiso.jpg': kagisoImg,
  '/avatars/usr_naidoo.jpg': naidooImg,
  '/avatars/usr_dlamini.jpg': dlaminiImg,
  '/avatars/usr_palesa.jpg': palesaImg,
  '/avatars/usr_both.jpg': bothImg,
  usr_mokoena: mokoenaImg,
  usr_thandi: thandiImg,
  usr_sipho: siphoImg,
  usr_leratop: leratopImg,
  usr_johnson: johnsonImg,
  usr_kagiso: kagisoImg,
  usr_naidoo: naidooImg,
  usr_dlamini: dlaminiImg,
  usr_palesa: palesaImg,
  usr_both: bothImg,
};

const NAME_AVATARS: Record<string, string> = {
  'dr. lerato mokoena': mokoenaImg,
  'thandi mabaso': thandiImg,
  'thandi m.': thandiImg,
  'sipho khumalo': siphoImg,
  'sipho k.': siphoImg,
  'lerato pillay': leratopImg,
  'dr. michael johnson': johnsonImg,
  'kagiso ndlovu': kagisoImg,
  'dr. anisha naidoo': naidooImg,
  'dr. zanele dlamini': dlaminiImg,
  'palesa mahlangu': palesaImg,
  'dr. sibusiso ndlovu': bothImg,
};

export function resolveAvatar(src?: string | null, name?: string): string | undefined {
  if (src === null) return undefined;
  if (src) {
    if (BUNDLED_AVATARS[src]) return BUNDLED_AVATARS[src];
    return src;
  }
  if (name) {
    const key = name.trim().toLowerCase();
    if (NAME_AVATARS[key]) return NAME_AVATARS[key];
  }
  return undefined;
}
