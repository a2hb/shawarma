// Asked once, on the first sign-in: see the code, or just a player. Settings and the song panel change it later.
import { Modal } from '../projects/Modal';
import { t } from '../i18n';

export function ViewChoice(props: { onChoose(showCode: boolean): void }) {
  return (
    <Modal title={t('studio.viewChoice.title')} onClose={() => props.onChoose(true)} className="view-choice">
      <div className="view-choice-options">
        <button className="view-choice-option" onClick={() => props.onChoose(false)}>
          <span className="view-choice-pic player-pic" aria-hidden="true"><i /><b /><b /><b /></span>
          <strong>{t('studio.viewChoice.music')}</strong>
          <span>{t('studio.viewChoice.musicText')}</span>
        </button>
        <button className="view-choice-option" onClick={() => props.onChoose(true)}>
          <span className="view-choice-pic code-pic" aria-hidden="true"><b /><b /><b /><b /></span>
          <strong>{t('studio.viewChoice.code')}</strong>
          <span>{t('studio.viewChoice.codeText')}</span>
        </button>
      </div>
      <p className="muted">{t('studio.viewChoice.switch')}</p>
    </Modal>
  );
}
