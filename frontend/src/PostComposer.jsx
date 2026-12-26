import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ImagePlus, Send, Save, Trash2, RefreshCw, AlertCircle,
  Upload, X, Eye, Hash, Video, FileImage, Link2, FileSpreadsheet
} from 'lucide-react';

const API = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:5000/api').replace(/\\/$/, '');
const CHANNELS = [
  ['facebook','Facebook'],['instagram','Instagram'],['linkedin','LinkedIn'],
  ['google_business','Google Business Profile'],['youtube','YouTube'],
  ['pinterest','Pinterest'],['x','X'],['threads','Threads']
];
const MAX_FILE_SIZE = 20 * 1024 * 1024;

export default function PostComposer() {
  const [caption,setCaption] = useState('');
  const [mediaUrl,setMediaUrl] = useState('');
  const [previewUrl,setPreviewUrl] = useState('');
  const [selected,setSelected] = useState(['facebook']);
  const [posts,setPosts] = useState([]);
  const [busy,setBusy] = useState(false);
  const [uploading,setUploading] = useState(false);
  const [message,setMessage] = useState('');
  const [error,setError] = useState('');
  const [publishKey,setPublishKey] = useState('');
  const [editingId,setEditingId] = useState(null);
  const [mediaKind,setMediaKind] = useState('image');
  const bulkInputRef = useRef(null);

  const hashtagCount = useMemo(() => (caption.match(/#[\\p{L}\\p{N}_]+/gu) || []).length, [caption]);

  async function loadPosts() {
    setBusy(true); setError('');
    try {
      const r = await fetch(`${API}/posts`);
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Could not load posts');
      setPosts(d.posts || []);
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { loadPosts(); }, []);

  function reset() {
    setCaption(''); setMediaUrl(''); setPreviewUrl('');
    setSelected(['facebook']); setEditingId(null); setMediaKind('image');
  }

  async function uploadFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      setError('Choose a valid image or video file.'); return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('File is too large. Maximum size is 20 MB.'); return;
    }
    setError(''); setMessage(''); setUploading(true);
    setPreviewUrl(URL.createObjectURL(file));
    setMediaKind(file.type.startsWith('video/') ? 'video' : 'image');
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await fetch(`${API}/uploads`, { method:'POST', body:form });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Upload failed');
      setMediaUrl(d.media_url);
      setMessage('Media uploaded. Add a caption and save your draft.');
    } catch(e) {
      setMediaUrl('');
      setError(e.message);
    } finally { setUploading(false); }
  }

  async function save(e) {
    e.preventDefault();
    if (!caption.trim() && !mediaUrl.trim()) { setError('Add a caption or media first.'); return; }
    if (!selected.length) { setError('Select at least one social platform.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const r = await fetch(editingId ? `${API}/posts/${editingId}` : `${API}/posts`, {
        method: editingId ? 'PUT' : 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({caption,media_url:mediaUrl,platforms:selected})
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Save failed');
      setMessage(editingId ? 'Draft updated.' : 'Draft saved successfully.');
      reset(); await loadPosts();
    } catch(x) { setError(x.message); }
    finally { setBusy(false); }
  }

  async function importBulk(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await fetch(`${API}/posts/bulk`, {method:'POST',body:form});
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Bulk import failed');
      setMessage(`${d.created_count} draft post(s) imported from spreadsheet.`);
      await loadPosts();
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function publish(id) {
    if (!publishKey.trim()) { setError('Enter the backend publishing key first.'); return; }
    if (!window.confirm('Publish using the configured official platform APIs?')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const r = await fetch(`${API}/posts/${id}/publish`, {method:'POST',headers:{'X-Publish-Key':publishKey}});
      const d = await r.json();
      if (!r.ok && !d.post) throw new Error(d.error || 'Publish failed');
      setMessage(d.success ? 'Publishing request completed. Review platform results.' : 'Publishing failed. Review platform errors.');
      await loadPosts();
    } catch(x) { setError(x.message); }
    finally { setBusy(false); }
  }

  async function remove(id) {
    if (!window.confirm('Delete this draft?')) return;
    setBusy(true);
    try {
      const r = await fetch(`${API}/posts/${id}`,{method:'DELETE'});
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Delete failed');
      setMessage('Draft deleted.'); await loadPosts();
    } catch(x) { setError(x.message); }
    finally { setBusy(false); }
  }

  function edit(p) {
    setEditingId(p.id); setCaption(p.caption || '');
    setMediaUrl(p.media_url || ''); setPreviewUrl(p.media_url || '');
    setMediaKind((p.media_url || '').match(/\\.(mp4|mov)(\\?|$)/i) ? 'video' : 'image');
    setSelected(p.platforms || []);
    window.scrollTo({top:0,behavior:'smooth'});
  }

  return (
    <div className="composer-layout">
      <section className="data-panel composer-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">PUBLISHING STUDIO</span>
            <h2>{editingId ? 'Edit your post' : 'Create a post'}</h2>
            <p>Prepare content once and choose the channels where it belongs.</p>
          </div>
          <span className="composer-step">01 / CREATE</span>
        </div>

        <form onSubmit={save} className="composer-form">
          <label>Post caption
            <textarea rows="6" maxLength="5000" value={caption}
              onChange={e=>setCaption(e.target.value)}
              placeholder="What would you like to share with your audience? Add your message and #hashtags..." />
          </label>
          <div className="composer-count-row">
            <span><Hash size={13}/> {hashtagCount} hashtags</span>
            <span>{caption.length.toLocaleString()} / 5,000 characters</span>
          </div>

          <div className="media-upload-panel">
            <div className="media-upload-heading">
              <div><strong>Media attachment</strong><small>Add a photo or video to your post</small></div>
              <FileImage size={20}/>
            </div>
            <label className="upload-dropzone">
              <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime" onChange={uploadFile} />
              <span className="upload-icon"><Upload size={20}/></span>
              <strong>{uploading ? 'Uploading media...' : 'Click to upload image or video'}</strong>
              <small>JPG, PNG, WEBP, GIF, MP4 or MOV · up to 20 MB</small>
            </label>
            <label className="media-url-label"><span><Link2 size={14}/> Or use a public media URL</span>
              <input value={mediaUrl} onChange={e=>{setMediaUrl(e.target.value);setPreviewUrl(e.target.value);setMediaKind((e.target.value||'').match(/\\.(mp4|mov)(\\?|$)/i)?'video':'image');}} placeholder="https://example.com/your-image.jpg" />
            </label>
            {previewUrl && <div className="composer-preview">
              <div className="composer-preview-top"><span><Eye size={14}/> Media preview</span>
                <button type="button" onClick={()=>{setMediaUrl('');setPreviewUrl('');}} aria-label="Remove media"><X size={15}/></button>
              </div>
              {mediaKind === 'video' ? <video src={previewUrl} controls /> : <img src={previewUrl} alt="Post preview" onError={e=>{e.currentTarget.style.display='none';}} />}
              <small>{mediaUrl ? 'Media URL attached' : 'Local preview only — upload to attach it to your draft'}</small>
            </div>}
          </div>

          <div className="channel-picker">
            <div className="channel-picker-title"><strong>Choose publishing channels</strong><span>{selected.length} selected</span></div>
            <div className="channel-grid">{CHANNELS.map(([id,label])=>
              <label className="channel-option" key={id}>
                <input type="checkbox" checked={selected.includes(id)}
                  onChange={e=>setSelected(old=>e.target.checked?[...old,id]:old.filter(x=>x!==id))}/>
                <span>{label}</span>
              </label>
            )}</div>
            <small className="channel-footnote">Publishing is available only where an official API adapter and valid credentials are configured. Other selected channels can be saved as drafts.</small>
          </div>

          <div className="composer-actions">
            <button className="primary-button" type="submit" disabled={busy || uploading}><Save size={16}/>{editingId ? 'Update draft' : 'Save as draft'}</button>
            {editingId && <button type="button" className="secondary-button" onClick={reset}>Cancel edit</button>}
          </div>
        </form>

        <div className="publish-key-field"><label>Publishing authorization key
          <input type="password" value={publishKey} onChange={e=>setPublishKey(e.target.value)} placeholder="Backend administrator key" autoComplete="off"/>
        </label><small>Kept in this page's memory only; never shared with social platforms.</small></div>
        {error && <p className="composer-error"><AlertCircle size={16}/>{error}</p>}
        {message && <p className="honest-note">{message}</p>}
        <p className="upload-storage-note">Note: uploaded files are stored on the backend server. For durable production media storage, connect persistent or object storage before relying on uploads after server redeploys.</p>
      </section>

      <section className="data-panel">
        <div className="panel-heading"><div><span className="eyebrow">CONTENT LIBRARY</span>
          <h2>Drafts & publishing history ({posts.length})</h2>
          <p>Post status and platform responses from the backend.</p>
        </div><div className="composer-library-actions"><input ref={bulkInputRef} type="file" accept=".xlsx,.csv" onChange={importBulk} hidden/><button className="secondary-button" onClick={()=>bulkInputRef.current?.click()} disabled={busy}><FileSpreadsheet size={15}/> Import Excel</button><button className="secondary-button" onClick={loadPosts} disabled={busy}><RefreshCw size={15}/> Refresh</button></div></div>
        {busy && <p>Loading saved content...</p>}
        {!busy && !posts.length && <p className="honest-note">No saved composer posts yet.</p>}
        <div className="composer-post-list">{posts.map(p=>
          <article className="composer-post" key={p.id}>
            <div className="composer-post-head"><strong>Post #{p.id}</strong><span className="post-badge">{p.status}</span></div>
            <p>{p.caption || '(Media only)'}</p>
            <small>Platforms: {(p.platforms || []).join(', ')}</small>
            {p.media_url && <a href={p.media_url} target="_blank" rel="noreferrer">Open attached media</a>}
            {p.publish_results && Object.keys(p.publish_results).length>0 && <pre className="publish-results">{JSON.stringify(p.publish_results,null,2)}</pre>}
            {p.status !== 'published' && <div className="composer-actions">
              <button className="primary-button" onClick={()=>publish(p.id)} disabled={busy}><Send size={15}/> Publish</button>
              <button className="secondary-button" onClick={()=>edit(p)} disabled={busy}>Edit</button>
              <button className="secondary-button" onClick={()=>remove(p.id)} disabled={busy}><Trash2 size={15}/> Delete</button>
            </div>}
          </article>
        )}</div>
      </section>
    </div>
  );
}
