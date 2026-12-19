// Porta de entrada: o editor só carrega depois do login. As fotos continuam só no aparelho.
import { iniciar, sair } from './login.js?v=1';
await iniciar({ nome: 'Revelar', logo: '<img src="icons/icon.svg" alt="">', precisa: 'revelar' });
document.body.classList.remove('fechado');
await import('./app.js');
const b = document.createElement('button');
b.className = 'btn ghost'; b.id = 'bSair'; b.textContent = 'Sair'; b.title = 'Sair da conta'; b.onclick = sair;
document.querySelector('header.top').append(b);
