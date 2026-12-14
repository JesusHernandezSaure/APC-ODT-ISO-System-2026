
import React, { useState } from 'react';
import { useODT } from './ODTContext';
import { UserRole, User } from './types';
import { Icons } from './constants';
import { OPERATIVE_AREAS, SUPPORT_DEPARTMENTS } from './workflowConfig';

const ALL_DEPARTMENTS = [
  'Cuentas',
  ...OPERATIVE_AREAS,
  ...SUPPORT_DEPARTMENTS
];

const UsersView: React.FC = () => {
  const { users, projects, manageUser, toggleUserStatus, removeUser, reassignUserWorkload, clients } = useODT();
  const [isEditing, setIsEditing] = useState<Partial<User> | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);

  const [dialog, setDialog] = useState<{ type: 'alert' | 'confirm', message: string, onConfirm?: () => void } | null>(null);
  const [offboardModal, setOffboardModal] = useState<{
    user: User;
    mode: 'deactivate' | 'delete';
    activeCount: number;
    standbyCount: number;
    clientCount: number;
  } | null>(null);
  const [reassignScope, setReassignScope] = useState<'non_finalized' | 'active_only' | 'none'>('non_finalized');
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [isProcessingOffboard, setIsProcessingOffboard] = useState(false);

  const getUserWorkload = (userId: string) => {
    let activeCount = 0;
    let standbyCount = 0;
    for (const p of projects || []) {
      if (p.deleted) continue;
      const statusStr = p.status as string;
      if (statusStr === 'Finalizado' || statusStr === 'Cancelado') continue;
      const isAssigned =
        (p.asignaciones || []).some(a => a.usuarioIds?.includes(userId) || a.usuarioId === userId) ||
        (p.assignedExecutives || []).includes(userId);
      if (!isAssigned) continue;
      if (statusStr === 'En revisión con cliente' || p.enStandby) {
        standbyCount++;
      } else {
        activeCount++;
      }
    }
    const clientCount = (clients || []).filter(c => (c.assignedExecutives || []).includes(userId)).length;
    return { activeCount, standbyCount, clientCount };
  };

  const openOffboardFlow = (target: User, mode: 'deactivate' | 'delete') => {
    const { activeCount, standbyCount, clientCount } = getUserWorkload(target.id);
    const total = activeCount + standbyCount + clientCount;

    if (total === 0) {
      setDialog({
        type: 'confirm',
        message:
          mode === 'delete'
            ? `¿Estás seguro de eliminar permanentemente al usuario ${target.name}? Esta acción no se puede deshacer.`
            : `¿Estás seguro de desactivar al usuario ${target.name}? Ya no podrá iniciar sesión en la plataforma.`,
        onConfirm: async () => {
          try {
            if (mode === 'delete') await removeUser(target.id);
            else await toggleUserStatus(target.id, false);
          } catch (err) {
            console.error(err);
            setDialog({ type: 'alert', message: 'Ocurrió un error al procesar el usuario.' });
          }
        }
      });
      return;
    }

    const candidates = (users || []).filter(
      u2 => u2.id !== target.id && u2.active && u2.role !== UserRole.Cliente
    );
    const sameDept = candidates.filter(
      u2 => (u2.department || '').toLowerCase() === (target.department || '').toLowerCase()
    );
    setTargetUserId(sameDept[0]?.id || candidates[0]?.id || '');
    setReassignScope('non_finalized');
    setOffboardModal({
      user: target,
      mode,
      activeCount,
      standbyCount,
      clientCount
    });
  };

  const handleConfirmOffboard = async () => {
    if (!offboardModal) return;
    if (reassignScope !== 'none' && !targetUserId) {
      setDialog({ type: 'alert', message: 'Selecciona un usuario destino para reasignar la carga.' });
      return;
    }

    setIsProcessingOffboard(true);
    try {
      let summary = { updatedProjects: 0, updatedClients: 0 };
      if (reassignScope !== 'none' && targetUserId) {
        summary = await reassignUserWorkload(offboardModal.user.id, targetUserId, reassignScope);
      }

      if (offboardModal.mode === 'delete') {
        await removeUser(offboardModal.user.id);
      } else {
        await toggleUserStatus(offboardModal.user.id, false);
      }

      const targetName = users.find(u2 => u2.id === targetUserId)?.name || targetUserId;
      const actionVerb = offboardModal.mode === 'delete' ? 'eliminado' : 'desactivado';
      const msg =
        reassignScope === 'none'
          ? `Usuario ${offboardModal.user.name} ${actionVerb} sin reasignar ODTs.`
          : `Usuario ${offboardModal.user.name} ${actionVerb}. Se reasignaron ${summary.updatedProjects} ODT(s)${
              summary.updatedClients > 0 ? ` y ${summary.updatedClients} cliente(s)` : ''
            } a ${targetName}.`;

      setOffboardModal(null);
      setDialog({ type: 'alert', message: msg });
    } catch (error) {
      console.error('Error en baja/reasignación masiva:', error);
      setDialog({ type: 'alert', message: 'Error al reasignar las ODTs o actualizar el usuario.' });
    } finally {
      setIsProcessingOffboard(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditing || !isEditing.username || !isEditing.name || !isEditing.password) {
      setDialog({ type: 'alert', message: "Por favor, complete todos los campos requeridos." });
      return;
    }

    const isClient = isEditing.role === UserRole.Cliente;

    if (!isClient && (!isEditing.roles || isEditing.roles.length === 0)) {
      setDialog({ type: 'alert', message: "El usuario debe tener al menos un rol asignado en la lista de roles." });
      return;
    }

    try {
      // Auto-fill roles for client and cleanup department
      const finalRoles = isClient ? [UserRole.Cliente] : (isEditing.roles || []);
      const finalDept = isClient ? 'CLIENTE' : (isEditing.department || 'Cuentas');

      // Ensure the main role is consistent with the roles array
      const finalRole = isClient ? UserRole.Cliente : (finalRoles.includes(isEditing.role as UserRole) 
        ? isEditing.role 
        : finalRoles[0]);
        
      await manageUser({ 
        ...isEditing, 
        role: finalRole as UserRole,
        roles: finalRoles,
        department: finalDept
      });
      setIsEditing(null);
      setDialog({ type: 'alert', message: "¡Usuario guardado correctamente!" });
    } catch (error) {
      console.error("Error al guardar usuario:", error);
      setDialog({ type: 'alert', message: "Error al guardar usuario." });
    }
  };

  const seedTestUsers = async () => {
    setDialog({
      type: 'confirm',
      message: "¿Deseas generar los usuarios de prueba con la estructura oficial APC?",
      onConfirm: async () => {
        setIsSeeding(true);
        
        const testUsers = [
          { name: 'Admin General', username: 'admin.apc', password: '123', role: UserRole.Admin, department: 'Sistemas', roles: [UserRole.Admin] },
          { name: 'Líder de Cuentas', username: 'cuentas.lider', password: '123', role: UserRole.Cuentas_Lider, department: 'Cuentas', roles: [UserRole.Cuentas_Lider] },
          { name: 'Ejecutivo Cuentas 1', username: 'cuentas.opera1', password: '123', role: UserRole.Cuentas_Opera, department: 'Cuentas', roles: [UserRole.Cuentas_Opera] },
          { name: 'Líder Creativo', username: 'creativo.lider', password: '123', role: UserRole.Lider_Operativo, department: 'Creativo', roles: [UserRole.Lider_Operativo] },
          { name: 'Diseñador Senior', username: 'diseno.opera', password: '123', role: UserRole.Operativo, department: 'Arte', roles: [UserRole.Operativo] },
          { name: 'Director Médico', username: 'medical.lider', password: '123', role: UserRole.Medico_Lider, department: 'Médico', roles: [UserRole.Medico_Lider, UserRole.Correccion] },
          { name: 'Médico Operativo', username: 'medical.opera', password: '123', role: UserRole.Medico_Opera, department: 'Médico', roles: [UserRole.Medico_Opera] },
          { name: 'Editor Audiovisual', username: 'video.opera', password: '123', role: UserRole.Operativo, department: 'Audio y Video', roles: [UserRole.Operativo] },
          { name: 'Desarrollador Digital', username: 'digital.opera', password: '123', role: UserRole.Operativo, department: 'Digital', roles: [UserRole.Operativo] },
          { name: 'QA Lider (Master)', username: 'qa.lider', password: '123', role: UserRole.Correccion, department: 'QA', roles: [UserRole.Correccion] },
          { name: 'Analista Finanzas', username: 'finanzas.test', password: '123', role: UserRole.Operativo, department: 'Administración', roles: [UserRole.Operativo] },
        ];

        try {
          for (const u of testUsers) {
            await manageUser({ ...u, active: true });
          }
          setDialog({ type: 'alert', message: "¡Estructura de usuarios de prueba creada exitosamente!" });
        } catch {
          setDialog({ type: 'alert', message: "Error en el proceso de semillado." });
        } finally {
          setIsSeeding(false);
        }
      }
    });
  };

  const ROLE_LABELS: Record<string, string> = {
    [UserRole.Admin]: 'Administrador',
    [UserRole.Cuentas_Lider]: 'Líder Cuentas',
    [UserRole.Cuentas_Opera]: 'Ejecutivo Cuentas',
    [UserRole.Lider_Operativo]: 'Líder Operativo',
    [UserRole.Operativo]: 'Operativo',
    [UserRole.Correccion]: 'Líder de QA',
    [UserRole.QA_Opera]: 'QA Operativo',
    [UserRole.Medico_Lider]: 'Médico Líder',
    [UserRole.Medico_Opera]: 'Médico Operativo',
    [UserRole.Cliente]: 'Cliente Agency Hub (Portal)'
  };

  if (!users) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-apc-green"></div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-fadeIn">
      <header className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">Gestión de Usuarios</h1>
          <p className="text-slate-500 font-medium text-sm italic">Estructura Oficial APC - Protocolo ISO 9001</p>
        </div>
        <div className="flex gap-3">
          <button 
            disabled={isSeeding}
            onClick={seedTestUsers}
            className="bg-slate-100 text-slate-600 px-6 py-3 rounded-xl font-black text-xs hover:bg-slate-200 transition-all flex items-center gap-2"
          >
            {isSeeding ? 'GENERANDO...' : 'RE-SEMBRAR ESTRUCTURA APC'}
          </button>
          <button 
            onClick={() => setIsEditing({ 
              name: '', 
              username: '', 
              password: '', 
              department: 'Cuentas', 
              role: UserRole.Cuentas_Opera, 
              roles: [UserRole.Cuentas_Opera],
              active: true 
            })}
            className="bg-apc-green text-white px-6 py-3 rounded-xl font-black text-xs hover:bg-apc-green/80 transition-all shadow-lg shadow-apc-green/20 flex items-center gap-2"
          >
            <Icons.Plus /> NUEVO USUARIO
          </button>
        </div>
      </header>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-xl overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-black tracking-widest">
            <tr>
              <th className="px-6 py-5">Colaborador</th>
              <th className="px-6 py-5">ID (Username)</th>
              <th className="px-6 py-5">Departamento</th>
              <th className="px-6 py-5">Rol</th>
              <th className="px-6 py-5">Estatus</th>
              <th className="px-6 py-5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {(users || []).map(u => (
              <tr key={u.id} className="hover:bg-slate-50/50 transition-colors">
                <td className="px-6 py-4 font-black text-slate-800">{u.name}</td>
                <td className="px-6 py-4 font-mono text-xs font-bold text-apc-pink">@{u.username}</td>
                <td className="px-6 py-4 font-bold text-slate-500 uppercase text-[10px]">{u.department}</td>
                <td className="px-6 py-4">
                  <span className={`text-[9px] px-2 py-1 rounded-md font-black uppercase tracking-tight ${u.role === UserRole.QA_Opera ? 'bg-apc-pink/10 text-apc-pink' : 'bg-slate-900 text-white'}`}>
                    {ROLE_LABELS[u.role] || u.role}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <span className={`text-[9px] font-black uppercase px-2 py-1 rounded-md ${u.active ? 'bg-apc-green/10 text-apc-green' : 'bg-rose-50 text-rose-600'}`}>
                    {u.active ? 'ACTIVO' : 'INACTIVO'}
                  </span>
                </td>
                 <td className="px-6 py-4 text-right space-x-2">
                   <button onClick={() => setIsEditing({ ...u, roles: u.roles || [u.role] })} className="p-2 hover:bg-apc-green/10 rounded-lg text-slate-400 hover:text-apc-green transition-all">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                   </button>
                   <button
                     title={u.active ? 'Desactivar usuario' : 'Activar usuario'}
                     onClick={() => {
                       if (u.active) openOffboardFlow(u, 'deactivate');
                       else toggleUserStatus(u.id, true);
                     }}
                     className={`p-2 rounded-lg transition-all ${u.active ? 'hover:bg-rose-50 text-slate-300 hover:text-rose-500' : 'hover:bg-apc-green/10 text-slate-300 hover:text-apc-green'}`}
                   >
                      {u.active ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 2v20"/><path d="m5 15 7 7 7-7"/></svg>}
                   </button>
                   <button
                     title="Eliminar usuario"
                     onClick={() => openOffboardFlow(u, 'delete')}
                     className="p-2 hover:bg-rose-50 rounded-lg text-slate-300 hover:text-rose-500 transition-all"
                   >
                      <Icons.Trash className="w-4 h-4" />
                   </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isEditing && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-[1100] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-10 w-full max-w-md shadow-2xl animate-fadeIn border-t-8 border-apc-green">
            <h2 className="text-2xl font-black text-slate-900 mb-2">Configurar Usuario</h2>
            <p className="text-xs text-slate-400 font-bold uppercase tracking-widest mb-8">Gestión de Perfiles APC</p>
            
            <form onSubmit={handleSave} className="space-y-5">
               <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Alias / Nombre Sistema</label>
                  <input required value={isEditing.name || ''} onChange={e => setIsEditing({...isEditing, name: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" placeholder="Nombre corto" />
               </div>
               
               <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Nombre Completo (Público)</label>
                  <input value={isEditing.nombreCompleto || ''} onChange={e => setIsEditing({...isEditing, nombreCompleto: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" placeholder="Nombre completo oficial" />
               </div>
               
               <div className="grid grid-cols-2 gap-4">
                 <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">
                      {isEditing.role === UserRole.Cliente ? 'CORREO ELECTRÓNICO (Usado como ID de acceso)' : 'USERNAME (ID)'}
                    </label>
                    <input required value={isEditing.username || ''} onChange={e => setIsEditing({...isEditing, username: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-mono text-xs font-bold" placeholder={isEditing.role === UserRole.Cliente ? "email@ejemplo.com" : "usuario.id"} />
                 </div>
                 <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Password</label>
                    <input required type="text" value={isEditing.password || ''} onChange={e => setIsEditing({...isEditing, password: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" placeholder="••••••••" />
                 </div>
               </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Rol Principal</label>
                  <select 
                    value={isEditing.role} 
                    onChange={e => {
                      const newRole = e.target.value as UserRole;
                      if (newRole === UserRole.Cliente) {
                        setIsEditing({
                          ...isEditing, 
                          role: newRole, 
                          roles: [], 
                          department: 'Comercial'
                        });
                      } else {
                        const currentRoles = isEditing.roles || [];
                        const newRoles = currentRoles.includes(newRole) ? currentRoles : [...currentRoles, newRole];
                        setIsEditing({...isEditing, role: newRole, roles: newRoles});
                      }
                    }} 
                    className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green font-black text-xs appearance-none cursor-pointer"
                  >
                    {Object.entries(ROLE_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>{label}</option>
                    ))}
                  </select>
               </div>

               {isEditing.role !== UserRole.Cliente && (
                 <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Roles Adicionales (Multirole)</label>
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl border-2 border-slate-100 max-h-40 overflow-y-auto">
                      {Object.entries(ROLE_LABELS).filter(([val]) => val !== UserRole.Cliente).map(([val, label]) => {
                        const roleVal = val as UserRole;
                        const isChecked = !!isEditing.roles?.includes(roleVal);
                        return (
                          <label key={val} className="flex items-center gap-2 cursor-pointer group">
                            <input 
                              type="checkbox" 
                              checked={isChecked}
                              onChange={() => {
                                const currentRoles = isEditing.roles || [];
                                let newRoles: UserRole[];
                                
                                if (currentRoles.includes(roleVal)) {
                                  newRoles = currentRoles.filter(r => r !== roleVal);
                                } else {
                                  newRoles = [...currentRoles, roleVal];
                                }
                                
                                setIsEditing({ ...isEditing, roles: newRoles });
                              }}
                              className="w-4 h-4 rounded border-slate-300 text-apc-green focus:ring-apc-green"
                            />
                            <span className="text-[10px] font-bold text-slate-600 group-hover:text-apc-green transition-colors">{label}</span>
                          </label>
                        );
                      })}
                    </div>
                 </div>
               )}

                {isEditing.role !== UserRole.Cliente && (
                  <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1">Departamento</label>
                    <select value={isEditing.department} onChange={e => setIsEditing({...isEditing, department: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green font-black text-xs appearance-none cursor-pointer">
                      {ALL_DEPARTMENTS.map(dept => <option key={dept} value={dept}>{dept.toUpperCase()}</option>)}
                    </select>
                  </div>
                )}

                {/* Brand Assignment for Clients */}
                {isEditing.role === UserRole.Cliente && (
                  <div className="animate-fadeIn p-4 bg-apc-pink/5 border border-apc-pink/10 rounded-2xl">
                    <label className="text-[10px] font-black text-apc-pink uppercase mb-2 block ml-1">Marcas / Clientes Asignados</label>
                    <div className="bg-white/50 p-3 rounded-xl border-2 border-slate-100 max-h-48 overflow-y-auto space-y-1">
                      {(!clients || clients.length === 0) ? (
                        <p className="text-[10px] font-bold text-slate-400 italic">No hay clientes registrados.</p>
                      ) : (
                        clients.map(client => {
                          const isAssigned = !!isEditing.marcasAsignadas?.includes(client.id);
                          return (
                            <label key={client.id} className="flex items-center gap-2 cursor-pointer hover:bg-white p-1 rounded-lg transition-colors group">
                              <input 
                                type="checkbox"
                                checked={isAssigned}
                                onChange={() => {
                                  const current = isEditing.marcasAsignadas || [];
                                  const next = isAssigned 
                                    ? current.filter(id => id !== client.id)
                                    : [...current, client.id];
                                  setIsEditing({ ...isEditing, marcasAsignadas: next });
                                }}
                                className="w-4 h-4 rounded border-slate-300 text-apc-pink focus:ring-apc-pink"
                              />
                              <span className="text-[10px] font-black text-slate-600 uppercase group-hover:text-apc-pink transition-colors">{client.name}</span>
                            </label>
                          );
                        })
                      )}
                    </div>
                    <p className="text-[8px] text-slate-400 font-bold uppercase tracking-tighter mt-2">Acceso exclusivo a estas marcas en el Agency Hub.</p>
                  </div>
                )}

                {/* Public Profile for Accounts/Executives */}
                {(isEditing.role === UserRole.Cuentas_Opera || isEditing.role === UserRole.Cuentas_Lider) && (
                  <div className="space-y-4 pt-4 border-t-2 border-slate-50 animate-fadeIn bg-slate-900/5 p-4 rounded-2xl">
                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-2">
                       <Icons.Ai className="w-3 h-3" /> Perfil Público (Agency Hub)
                    </p>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1 text-slate-400">Puesto Público</label>
                        <input 
                          value={isEditing.puestoPublico || ''} 
                          onChange={e => setIsEditing({...isEditing, puestoPublico: e.target.value})} 
                          className="w-full px-4 py-3 bg-white border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" 
                          placeholder="Ej. Account Manager" 
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1 text-slate-400">Teléfono Público</label>
                        <input 
                          value={isEditing.telefonoPublico || ''} 
                          onChange={e => setIsEditing({...isEditing, telefonoPublico: e.target.value})} 
                          className="w-full px-4 py-3 bg-white border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" 
                          placeholder="+52 1..." 
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1 text-slate-400">Email Público (Contacto para el cliente)</label>
                      <input 
                        type="email" 
                        value={isEditing.emailPublico || ''} 
                        onChange={e => setIsEditing({...isEditing, emailPublico: e.target.value})} 
                        className="w-full px-4 py-3 bg-white border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm" 
                        placeholder="ejemplo@apcpublicidad.com" 
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-slate-500 uppercase mb-1.5 block ml-1 text-slate-400">URL Foto de Perfil</label>
                      <input 
                        value={isEditing.fotoUrl || ''} 
                        onChange={e => setIsEditing({...isEditing, fotoUrl: e.target.value})} 
                        className="w-full px-4 py-3 bg-white border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green transition-all font-bold text-sm text-[10px]" 
                        placeholder="https://images.unsplash.com/..." 
                      />
                    </div>
                  </div>
                )}

               <div className="flex gap-4 pt-6">
                  <button type="button" onClick={() => setIsEditing(null)} className="flex-1 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest hover:text-slate-600 transition-colors">Cerrar</button>
                  <button type="submit" className="flex-2 px-8 py-4 bg-apc-green text-white font-black text-[10px] uppercase tracking-widest rounded-xl hover:bg-apc-green/80 transition-all shadow-xl shadow-apc-green/20">Guardar Cambios</button>
               </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Reassignment & Offboarding Modal */}
      {offboardModal && (() => {
        const { user: target, mode, activeCount, standbyCount, clientCount } = offboardModal;
        const totalProjects = activeCount + standbyCount;
        const candidates = (users || []).filter(
          u2 => u2.id !== target.id && u2.active && u2.role !== UserRole.Cliente
        );
        const sameDeptCandidates = candidates.filter(
          u2 => (u2.department || '').toLowerCase() === (target.department || '').toLowerCase()
        );
        const otherCandidates = candidates.filter(
          u2 => (u2.department || '').toLowerCase() !== (target.department || '').toLowerCase()
        );

        return (
          <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-md z-[1500] flex items-center justify-center p-4">
            <div className={`bg-white rounded-3xl p-8 w-full max-w-lg shadow-2xl animate-fadeIn border-t-8 ${mode === 'delete' ? 'border-rose-500' : 'border-amber-500'}`}>
              <div className="mb-6">
                <span className={`inline-block text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-md mb-2 ${mode === 'delete' ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-700'}`}>
                  {mode === 'delete' ? 'Eliminación de Usuario' : 'Desactivación de Usuario'}
                </span>
                <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                  Reasignar Carga antes de Continuar
                </h2>
                <p className="text-xs font-bold text-slate-500 mt-1">
                  {target.name} (<span className="font-mono text-apc-pink">@{target.username}</span> · {target.department})
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 mb-6">
                <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 text-center">
                  <p className="text-2xl font-black text-slate-900">{activeCount}</p>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mt-0.5">En Producción</p>
                </div>
                <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 text-center">
                  <p className="text-2xl font-black text-amber-600">{standbyCount}</p>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mt-0.5">Standby Cliente</p>
                </div>
                <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 text-center">
                  <p className="text-2xl font-black text-apc-pink">{clientCount}</p>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mt-0.5">Clientes</p>
                </div>
              </div>

              <div className="space-y-4 mb-6">
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-2">
                    Alcance de la reasignación
                  </label>
                  <div className="space-y-2">
                    <label className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${reassignScope === 'non_finalized' ? 'border-apc-green bg-apc-green/5' : 'border-slate-100 hover:border-slate-200'}`}>
                      <input
                        type="radio"
                        name="reassignScope"
                        checked={reassignScope === 'non_finalized'}
                        onChange={() => setReassignScope('non_finalized')}
                        className="mt-0.5 text-apc-green focus:ring-apc-green"
                      />
                      <div>
                        <p className="text-xs font-black text-slate-800">
                          Todas las ODTs no finalizadas ({totalProjects}) {clientCount > 0 ? `+ ${clientCount} cliente(s)` : ''}
                        </p>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Recomendado. Incluye piezas en revisión con cliente para que no queden huérfanas si piden cambios.
                        </p>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3 p-3 rounded-xl border-2 transition-all ${activeCount === 0 && clientCount === 0 ? 'opacity-50 cursor-not-allowed border-slate-100' : reassignScope === 'active_only' ? 'border-apc-green bg-apc-green/5 cursor-pointer' : 'border-slate-100 hover:border-slate-200 cursor-pointer'}`}>
                      <input
                        type="radio"
                        name="reassignScope"
                        disabled={activeCount === 0 && clientCount === 0}
                        checked={reassignScope === 'active_only'}
                        onChange={() => setReassignScope('active_only')}
                        className="mt-0.5 text-apc-green focus:ring-apc-green"
                      />
                      <div>
                        <p className="text-xs font-black text-slate-800">
                          Solo ODTs en producción activa ({activeCount}) {clientCount > 0 ? `+ ${clientCount} cliente(s)` : ''}
                        </p>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Excluye ODTs en espera con cliente (Standby) y finalizadas.
                        </p>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${reassignScope === 'none' ? 'border-rose-400 bg-rose-50/50' : 'border-slate-100 hover:border-slate-200'}`}>
                      <input
                        type="radio"
                        name="reassignScope"
                        checked={reassignScope === 'none'}
                        onChange={() => setReassignScope('none')}
                        className="mt-0.5 text-rose-500 focus:ring-rose-500"
                      />
                      <div>
                        <p className="text-xs font-black text-slate-800">No reasignar ODTs (dejar sin reemplazo)</p>
                        <p className="text-[11px] text-slate-500 font-medium">
                          Las asignaciones actuales permanecerán apuntando a este usuario.
                        </p>
                      </div>
                    </label>
                  </div>
                </div>

                {reassignScope !== 'none' && (
                  <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">
                      Delegar carga a:
                    </label>
                    {candidates.length === 0 ? (
                      <p className="text-xs font-bold text-rose-600 bg-rose-50 p-3 rounded-xl">
                        No hay otros usuarios activos disponibles para recibir la carga.
                      </p>
                    ) : (
                      <select
                        value={targetUserId}
                        onChange={e => setTargetUserId(e.target.value)}
                        className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl outline-none focus:border-apc-green font-bold text-xs text-slate-800 cursor-pointer"
                      >
                        {sameDeptCandidates.length > 0 && (
                          <optgroup label={`Mismo departamento (${target.department})`}>
                            {sameDeptCandidates.map(u2 => (
                              <option key={u2.id} value={u2.id}>
                                {u2.name} (@{u2.username}) — {ROLE_LABELS[u2.role] || u2.role}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherCandidates.length > 0 && (
                          <optgroup label="Otros colaboradores activos">
                            {otherCandidates.map(u2 => (
                              <option key={u2.id} value={u2.id}>
                                {u2.name} (@{u2.username}) · {u2.department} — {ROLE_LABELS[u2.role] || u2.role}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    )}
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={isProcessingOffboard}
                  onClick={() => setOffboardModal(null)}
                  className="flex-1 py-3.5 bg-slate-100 text-slate-600 font-black text-xs rounded-xl hover:bg-slate-200 transition-all disabled:opacity-50"
                >
                  CANCELAR
                </button>
                <button
                  type="button"
                  disabled={isProcessingOffboard || (reassignScope !== 'none' && !targetUserId)}
                  onClick={handleConfirmOffboard}
                  className={`flex-1 py-3.5 text-white font-black text-xs rounded-xl transition-all shadow-lg disabled:opacity-50 ${
                    mode === 'delete'
                      ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200'
                      : 'bg-amber-500 hover:bg-amber-600 shadow-amber-200'
                  }`}
                >
                  {isProcessingOffboard
                    ? 'PROCESANDO...'
                    : mode === 'delete'
                      ? (reassignScope === 'none' ? 'ELIMINAR SIN REASIGNAR' : 'REASIGNAR Y ELIMINAR')
                      : (reassignScope === 'none' ? 'DESACTIVAR SIN REASIGNAR' : 'REASIGNAR Y DESACTIVAR')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Custom Dialog */}
      {dialog && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[2000] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-8 w-full max-w-sm shadow-2xl animate-fadeIn text-center">
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${dialog.type === 'confirm' ? 'bg-amber-100 text-amber-600' : 'bg-apc-green/10 text-apc-green'}`}>
              <Icons.Ai />
            </div>
            <h3 className="text-xl font-black text-slate-900 mb-2">
              {dialog.type === 'confirm' ? 'Confirmar Acción' : 'Notificación'}
            </h3>
            <p className="text-slate-500 font-medium text-sm mb-8">{dialog.message}</p>
            <div className="flex gap-3">
              {dialog.type === 'confirm' && (
                <button 
                  onClick={() => setDialog(null)}
                  className="flex-1 py-3 bg-slate-100 text-slate-600 font-black text-xs rounded-xl hover:bg-slate-200 transition-all"
                >
                  CANCELAR
                </button>
              )}
              <button 
                onClick={() => {
                  if (dialog.onConfirm) dialog.onConfirm();
                  setDialog(null);
                }}
                className={`flex-1 py-3 text-white font-black text-xs rounded-xl transition-all shadow-lg ${dialog.type === 'confirm' ? 'bg-amber-500 hover:bg-amber-600 shadow-amber-200' : 'bg-apc-green hover:bg-apc-green/80 shadow-apc-green/20'}`}
              >
                {dialog.type === 'confirm' ? 'CONFIRMAR' : 'ENTENDIDO'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UsersView;
