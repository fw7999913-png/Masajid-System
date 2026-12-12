// Compact approval & signature section displayed at the bottom of saved Engineering Form submissions.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  signerRoleLabels,
  type FormSignatureRecord,
  type SavedSignatureRecord,
  type SignerRole,
} from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { SignaturePadModal } from './SignaturePadModal'

export function FormSignaturesSection({
  projectId,
  submissionId,
  userName,
  canEdit,
}: {
  projectId: string
  submissionId: string
  userName: string
  canEdit: boolean
}) {
  const [signatures, setSignatures] = useState<FormSignatureRecord[]>([])
  const [savedSig, setSavedSig] = useState<SavedSignatureRecord | null>(null)
  const [revision, setRevision] = useState(0)
  const [openPad, setOpenPad] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    Promise.all([
      api<FormSignatureRecord[]>(
        `projects/${encodeURIComponent(projectId)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures`,
      ),
      canEdit ? api<{ signature: SavedSignatureRecord | null }>('me/signature') : Promise.resolve({ signature: null }),
    ])
      .then(([list, savedRes]) => {
        if (!active) return
        setSignatures(list)
        setSavedSig(savedRes.signature)
      })
      .catch(() => {
        // Non-blocking secondary panel.
      })
    return () => { active = false }
  }, [projectId, submissionId, canEdit, revision])

  async function applySaved() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api<FormSignatureRecord>(
        `projects/${encodeURIComponent(projectId)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures/apply-saved`,
        'POST',
        { signerRole: 'supervisor' },
      )
      setNotice('تم اعتماد الاستمارة بتوقيعك المحفوظ وسيظهر تلقائيًا في ملف PDF.')
      setRevision((r) => r + 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function saveDrawn(payload: {
    blob: Blob
    signerRole: SignerRole
    signerName: string
    signerTitle: string
  }) {
    setError('')
    setNotice('')
    await uploadBinaryEndpoint<FormSignatureRecord>(
      `projects/${encodeURIComponent(projectId)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures/draw`,
      payload.blob,
      {
        'X-Signer-Role': encodeURIComponent(payload.signerRole),
        'X-Signer-Name': encodeURIComponent(payload.signerName),
        ...(payload.signerTitle ? { 'X-Signer-Title': encodeURIComponent(payload.signerTitle) } : {}),
      },
    )
    setOpenPad(false)
    setNotice('تم حفظ التوقيع وسيظهر في خانة الاعتماد بملف PDF.')
    setRevision((r) => r + 1)
  }

  async function archiveSig(sigId: string) {
    setBusy(true)
    setError('')
    try {
      await api(
        `projects/${encodeURIComponent(projectId)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures/${encodeURIComponent(sigId)}/archive`,
        'POST',
        {},
      )
      setRevision((r) => r + 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="detail-panel form-signatures-panel" aria-labelledby="form-sigs-title">
      <div className="field-shortcuts-head">
        <div>
          <p className="eyebrow">الاعتماد والتوقيع</p>
          <h2 id="form-sigs-title">توقيع الاستمارة ({signatures.length})</h2>
        </div>
        {canEdit && (
          <div className="button-row">
            {savedSig ? (
              <button type="button" className="button-link compact-btn" disabled={busy} onClick={() => void applySaved()}>
                <Icon name="check" />
                <span>اعتماد بتوقيعي المحفوظ</span>
              </button>
            ) : (
              <Link className="button-secondary compact-btn" to="/account">
                رفع توقيعي المحفوظ
              </Link>
            )}
            <button type="button" className="button-secondary compact-btn" disabled={busy} onClick={() => setOpenPad(true)}>
              <Icon name="pen" />
              <span>توقيع بالإصبع الآن</span>
            </button>
          </div>
        )}
      </div>

      {notice && <p className="success-banner" role="status">{notice}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}

      {signatures.length === 0 ? (
        <p className="muted-line">
          لم يُضف توقيع إلكتروني بعد. يمكنك الاعتماد بتوقيعك المحفوظ أو التوقيع بالإصبع (للمشرف أو المقاول أو الإمام) لإدراجه تلقائيًا في PDF.
        </p>
      ) : (
        <div className="signatures-grid">
          {signatures.map((sig) => (
            <div key={sig.id} className="signature-card">
              <div className="signature-card-meta">
                <strong>{sig.signerName}</strong>
                <span className="pill-badge">
                  {signerRoleLabels[sig.signerRole]}
                  {sig.signerTitle ? ` — ${sig.signerTitle}` : ''}
                </span>
              </div>
              <img
                className="signature-thumb"
                src={`/api/projects/${encodeURIComponent(projectId)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures/${encodeURIComponent(sig.id)}/content`}
                alt={`توقيع ${sig.signerName}`}
              />
              <div className="signature-card-foot">
                <span>{formatSaudiDateTime(sig.createdAt)}</span>
                {sig.canEdit && (
                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    disabled={busy}
                    onClick={() => void archiveSig(sig.id)}
                  >
                    إزالة
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {openPad && (
        <SignaturePadModal
          defaultName={userName}
          onCancel={() => setOpenPad(false)}
          onSave={saveDrawn}
        />
      )}
    </section>
  )
}
