import { createRoot } from 'react-dom/client';
import 'bulma/css/bulma.min.css';
import '../styles.css';
import '../tools/tools.css';
import BackingApp from './BackingApp';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The #root element is missing from backing.html.');

createRoot(rootElement).render(<BackingApp />);
