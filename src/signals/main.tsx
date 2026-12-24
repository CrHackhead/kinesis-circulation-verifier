import { createRoot } from 'react-dom/client';
import 'bulma/css/bulma.min.css';
import '../styles.css';
import './signals.css';
import SignalsApp from './SignalsApp';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The #root element is missing from signals.html.');

createRoot(rootElement).render(<SignalsApp />);
