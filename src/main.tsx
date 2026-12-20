import {createRoot} from 'react-dom/client';
import './style.css';
const root=createRoot(document.getElementById('root')!);
import('./App').then(({default:App})=>root.render(<App/>)).catch(e=>root.render(<main className="auth"><section className="card"><h1>Startup error</h1><p>{String(e)}</p></section></main>));
