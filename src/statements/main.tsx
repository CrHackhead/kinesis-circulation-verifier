import { createRoot } from 'react-dom/client';
import 'bulma/css/bulma.min.css';
import '../styles.css';
import '../tools/tools.css';
import StatementsApp from './StatementsApp';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The #root element is missing from statements.html.');

createRoot(rootElement).render(<StatementsApp />);
