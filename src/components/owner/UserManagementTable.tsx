'use client';

import React, { useState } from 'react';
import { useFormState } from 'react-dom';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/shadcn/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { createUserAction, updateUserAction } from '@/server/actions/user-management.actions';

type Site = {
    id: string;
    name: string;
    type: 'WAREHOUSE' | 'SHOP';
    code: string;
};

type User = {
    id: string;
    name: string;
    email: string;
    role: 'OWNER' | 'CENTRAL_MANAGER' | 'SELLER';
    assignedSiteId: string | null;
    siteName: string | null;
    isActive: boolean;
    createdAt: Date;
};

const roleLabels: Record<string, string> = {
    OWNER: 'Propriétaire',
    CENTRAL_MANAGER: 'Gestionnaire central',
    SELLER: 'Vendeur',
};

export function UserManagementTable({ users, sites }: { users: User[]; sites: Site[] }) {
    const [editingId, setEditingId] = useState<string | null>(null);
    const [showCreateForm, setShowCreateForm] = useState(false);

    const [createState, createAction] = useFormState(async (_prev: unknown, formData: FormData) => {
        const result = await createUserAction(_prev, formData);
        if (result.ok) setShowCreateForm(false);
        return result;
    }, { ok: false });

    const [updateState, updateAction] = useFormState(async (_prev: unknown, formData: FormData) => {
        const result = await updateUserAction(_prev, formData);
        if (result.ok) setEditingId(null);
        return result;
    }, { ok: false });

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <div />
                <Button onClick={() => setShowCreateForm(true)}>
                    Ajouter un utilisateur
                </Button>
            </div>

            {showCreateForm && (
                <Card>
                    <CardHeader>
                        <CardTitle>Nouvel utilisateur</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <form action={createAction} className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <Input name="name" placeholder="Nom complet" required />
                                <Input name="email" type="email" placeholder="Email" required />
                                <Select name="role" required>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Rôle" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="SELLER">Vendeur</SelectItem>
                                        <SelectItem value="CENTRAL_MANAGER">Gestionnaire central</SelectItem>
                                        <SelectItem value="OWNER">Propriétaire</SelectItem>
                                    </SelectContent>
                                </Select>
                                <Select name="assignedSiteId">
                                    <SelectTrigger>
                                        <SelectValue placeholder="Site (optionnel)" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="">Aucun site</SelectItem>
                                        {sites.map((site) => (
                                            <SelectItem key={site.id} value={site.id}>
                                                {site.name} ({site.code})
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            {createState.error && (
                                <p className="text-sm text-destructive">{createState.error}</p>
                            )}
                            <div className="flex gap-2">
                                <Button type="submit">Créer</Button>
                                <Button type="button" variant="secondary" onClick={() => setShowCreateForm(false)}>
                                    Annuler
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                </Card>
            )}

            <Card>
                <CardContent className="p-0">
                    <table className="w-full">
                        <thead className="border-b">
                            <tr>
                                <th className="text-left p-4 font-medium">Nom</th>
                                <th className="text-left p-4 font-medium">Email</th>
                                <th className="text-left p-4 font-medium">Rôle</th>
                                <th className="text-left p-4 font-medium">Site attribué</th>
                                <th className="text-left p-4 font-medium">Statut</th>
                                <th className="text-right p-4 font-medium">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {users.map((user) => (
                                <tr key={user.id} className="border-b hover:bg-muted/50">
                                    {editingId === user.id ? (
                                        <td colSpan={6} className="p-4">
                                            <form action={updateAction} className="grid grid-cols-5 gap-4">
                                                <input type="hidden" name="userId" value={user.id} />
                                                <Input name="name" defaultValue={user.name} required />
                                                <Select name="role" defaultValue={user.role}>
                                                    <SelectTrigger>
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="SELLER">Vendeur</SelectItem>
                                                        <SelectItem value="CENTRAL_MANAGER">Gestionnaire central</SelectItem>
                                                        <SelectItem value="OWNER">Propriétaire</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                                <Select name="assignedSiteId" defaultValue={user.assignedSiteId || ''}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Site" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="">Aucun site</SelectItem>
                                                        {sites.map((site) => (
                                                            <SelectItem key={site.id} value={site.id}>
                                                                {site.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <div className="flex gap-2">
                                                    <Button type="submit" size="sm">Enregistrer</Button>
                                                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditingId(null)}>
                                                        Annuler
                                                    </Button>
                                                </div>
                                            </form>
                                        </td>
                                    ) : (
                                        <>
                                            <td className="p-4">{user.name}</td>
                                            <td className="p-4 text-muted-foreground">{user.email}</td>
                                            <td className="p-4">
                                                <span className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-primary/10 text-primary">
                                                    {roleLabels[user.role]}
                                                </span>
                                            </td>
                                            <td className="p-4">{user.siteName || '-'}</td>
                                            <td className="p-4">
                                                <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs ${user.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
                                                    }`}>
                                                    {user.isActive ? 'Actif' : 'Inactif'}
                                                </span>
                                            </td>
                                            <td className="p-4 text-right">
                                                <Button variant="secondary" size="sm" onClick={() => setEditingId(user.id)}>
                                                    Modifier
                                                </Button>
                                            </td>
                                        </>
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </CardContent>
            </Card>
        </div>
    );
}